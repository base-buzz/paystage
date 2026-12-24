/**
 * Per-seller discovery-file facts for 402board (#1165, from R345).
 *
 * Each probed seller is asked for three files: `/openapi.json`, `/.well-known/x402` and `/llms.txt`. For each file we
 * record three separate booleans, never a combined payability score:
 *
 *   - `published`     — HTTP 200 and structurally the file it claims to be (not the HTML homepage);
 *   - `numericPrice`  — a positive numeric value beside a price-ish key, or a positive `$` figure;
 *   - `payee`         — at least one `0x` address in a payee-ish field that is **not a known token contract**.
 *
 * The trap from R345 is load-bearing: an address in a file is not a payee until it is not a token contract. Two
 * files named the Base USDC contract; counting it inflated the payee count. `KNOWN_TOKEN_CONTRACTS` is the explicit
 * exclusion list (USDC on Base, WETH on Base, zero address), and the probe stores the list it applied.
 */

export const DISCOVERY_FILES = [
  { id: "openapi", label: "openapi.json", path: "/openapi.json" },
  { id: "x402", label: ".well-known/x402", path: "/.well-known/x402" },
  { id: "llms", label: "llms.txt", path: "/llms.txt" },
];

/** Addresses that appear in discovery docs as the asset, never as the payee (R345). */
export const KNOWN_TOKEN_CONTRACTS = new Map([
  ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "USDC on Base"],
  ["0x4200000000000000000000000000000000000006", "WETH on Base"],
  ["0x0000000000000000000000000000000000000000", "zero address"],
]);

export const normalizeAddress = (address) => String(address ?? "").trim().toLowerCase();
export const isKnownTokenContract = (address) => KNOWN_TOKEN_CONTRACTS.has(normalizeAddress(address));

const ADDRESS_RE = /0x[a-fA-F0-9]{40}/g;
const HTML_RE = /^\s*<(!doctype\s+html|html\b)/i;

/** `isStructurallyValid` from the R344 probe, so a 200 HTML shell is never counted as a file. */
export function isPublishedFile(fileId, { status, contentType = "", text = "" } = {}) {
  if (status !== 200) return false;
  const body = String(text ?? "");
  if (/text\/html/i.test(contentType) || HTML_RE.test(body)) return false;
  if (fileId === "openapi") {
    try {
      const json = JSON.parse(body);
      return json !== null && typeof json === "object" && (typeof json.openapi === "string" || typeof json.swagger === "string");
    } catch {
      return false;
    }
  }
  if (fileId === "x402") {
    try {
      const json = JSON.parse(body);
      return (
        json !== null &&
        typeof json === "object" &&
        (typeof json.x402Version === "number" || Array.isArray(json.accepts) || Array.isArray(json.resources))
      );
    } catch {
      return false;
    }
  }
  if (fileId === "llms") {
    return body.trim().length >= 50 && !/^application\/json/i.test(contentType) && !/^\s*[{[]/.test(body);
  }
  return false;
}

const normalizeKey = (key) =>
  key
    .replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)
    .replace(/-/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");

const PAY_TO_KEY = /^(?:x_)?pay_?to(?:_|$)/;
const OTHER_PAYEE_KEY =
  /^(?:x_)?(?:payee|payees|recipient|recipients|payout|payout_address|payment_address|treasury|treasury_address|merchant|merchant_address|wallet|wallet_address|seller_address)(?:_|$)/;
const PRICE_KEY =
  /^(?:x_)?(?:price|price_usd|priceusd|unit_price|unitprice|amount|amount_usd|amountusd|amount_atomic|max_amount_required|maxamountrequired|cost|fee|fee_usd|feeusd|rate|charge|payment_amount|paymentamount|usd|usdc)(?:_|$)/;
const SKIP_PAYEE_CONTEXT = /^(?:parameters|properties|schemas?|definitions|ownershipproofs)$/;

function isPayToKey(key) {
  return PAY_TO_KEY.test(normalizeKey(key));
}

function isOtherPayeeKey(key) {
  return OTHER_PAYEE_KEY.test(normalizeKey(key));
}

function isPriceKey(key) {
  const normalized = normalizeKey(key);
  return PRICE_KEY.test(normalized) || /price|cost|fee/i.test(key);
}

function positiveNumberString(value) {
  const cleaned = String(value).trim().replace(/[$,\s]/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return false;
  return Number(cleaned) > 0;
}

function collectAddresses(value, depth, out) {
  if (depth > 4) return;
  if (typeof value === "string") {
    for (const match of value.matchAll(ADDRESS_RE)) out.add(normalizeAddress(match[0]));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAddresses(item, depth + 1, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const nested of Object.values(value)) collectAddresses(nested, depth + 1, out);
  }
}

function walkJson(value, path, out, inExample = false, skipPayeeContext = false) {
  if (typeof value === "string") return;
  if (typeof value === "number") {
    if (Number.isFinite(value) && value > 0) {
      const last = (path.split(".").pop() ?? "").replace(/\[\d+\]/g, "");
      if (isPriceKey(last)) out.numericPrice = true;
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      walkJson(value[index], `${path}[${index}]`, out, inExample, skipPayeeContext);
    }
    return;
  }
  if (!value || typeof value !== "object") return;

  for (const [key, nested] of Object.entries(value)) {
    const normalized = normalizeKey(key);
    const isExampleKey = /^(?:example|examples)$/i.test(key);
    const childSkip = skipPayeeContext || SKIP_PAYEE_CONTEXT.test(normalized) || isExampleKey;

    if (isPriceKey(key)) {
      if (typeof nested === "number" && Number.isFinite(nested) && nested > 0) out.numericPrice = true;
      if (typeof nested === "string" && positiveNumberString(nested)) out.numericPrice = true;
    }

    const payTo = isPayToKey(key);
    const otherPayee = isOtherPayeeKey(key);
    if (payTo) collectAddresses(nested, 0, out.addresses);
    else if (otherPayee && !inExample && !skipPayeeContext) collectAddresses(nested, 0, out.addresses);

    walkJson(nested, path ? `${path}.${key}` : key, out, inExample || isExampleKey, childSkip && !payTo);
  }
}

function extractTextPrice(text) {
  if (/\$\s*(?:0*[1-9]\d*(?:\.\d+)?|0*\.\d*[1-9]\d*)/.test(text)) return true;
  return /(?:price|amount|cost|fee|rate)\s*[:=]\s*"?\$?\s*(?:0*[1-9]\d*(?:\.\d+)?|0*\.\d*[1-9]\d*)/i.test(text);
}

/**
 * Extract the two facts from one file body. `llms.txt` is prose, the other two are JSON schemas with prose
 * fallbacks when a host serves malformed JSON under a 200.
 */
export function extractDiscoveryFacts(fileId, text) {
  const body = String(text ?? "");
  const out = { numericPrice: false, addresses: new Set() };

  if (fileId === "llms") {
    out.numericPrice = extractTextPrice(body);
    for (const match of body.matchAll(
      /(?:payto|payee|recipient|payout|wallet|treasury|payment address)\s*[:=]?\s*(0x[a-fA-F0-9]{40})/gi,
    )) {
      out.addresses.add(normalizeAddress(match[1]));
    }
    for (const match of body.matchAll(
      /(0x[a-fA-F0-9]{40})[^\n]{0,60}(?:payto|payee|recipient|payout|wallet|treasury)/gi,
    )) {
      out.addresses.add(normalizeAddress(match[1]));
    }
  } else {
    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
    if (parsed !== null) walkJson(parsed, "", out, false, false);
    if (!out.numericPrice) out.numericPrice = extractTextPrice(body);
  }

  const payees = [...out.addresses].filter((address) => !isKnownTokenContract(address));
  return { numericPrice: out.numericPrice, payee: payees.length > 0, payees };
}

/** One host's file facts, with the three booleans derived from a fetched response. */
export function factsForResponse(fileId, response) {
  const text = typeof response?.text === "string" ? response.text : "";
  const published = isPublishedFile(fileId, {
    status: response?.status ?? 0,
    contentType: response?.contentType ?? "",
    text,
  });
  if (!published) {
    return { status: response?.status ?? 0, published: false, numericPrice: false, payee: false, payees: [] };
  }
  const facts = extractDiscoveryFacts(fileId, text);
  return {
    status: response.status,
    published: true,
    numericPrice: facts.numericPrice,
    payee: facts.payee,
    payees: facts.payees,
  };
}

export function tokenContractList() {
  return [...KNOWN_TOKEN_CONTRACTS.entries()].map(([address, label]) => ({ address, label }));
}
