/**
 * The documented-cap warning (#1854).
 *
 * Three x402 routes on `x402.orthogonal.com` document a request cap. R822 measured the live 402s on
 * 2026-12-21: scrapegraphai `/scrapegraphai/api/search` `numResults=200` -> $2.00 (cap 20) and tavily
 * `/tavily/map` `limit=200` -> $0.20 (cap 100) both quote past the cap; crustdata
 * `/crustdata/person/search` `limit=200` -> $1.875 is *below* its cap of 1000, so R822's over-cap
 * label does not describe that measurement. A live re-read on 2026-12-26 measured crustdata
 * limit=1000, 1001 and 2000 all at $9.375 — the price stops at the cap while the body field can still
 * exceed it. These are recorded on the table entry rather than smoothed over.
 *
 * The warning is a buyer caution, not a price change: the guard does not clamp the 402. Under the
 * x402 `exact` scheme the buyer signs `maxAmountRequired`, the transfer is that amount, and a refund
 * would be a separate transfer the scheme does not make. So settlement equals the quote.
 *
 * The table is keyed by host, path and body field; the source and the date it was measured ride on
 * every warning and on the market-page sentence so the rule cannot be quoted without them.
 */

import { atomicToHuman } from "@paystage/policy";

/** The one research finding the table and the warning copy cite. */
export const OVER_CAP_SOURCE = "R822 — over-cap request fields are quoted, not rejected";
/** The date the three live 402s were measured. */
export const OVER_CAP_SOURCE_DATE = "2026-12-21";
/** A live re-read of the crustdata curve: limit=1000/1001/2000 all quote $9.375. */
export const OVER_CAP_REREAD_DATE = "2026-12-26";

/**
 * The settlement fact the warning must carry.
 *
 * The `exact` scheme settles at the signed `maxAmountRequired`; the quote and the transfer are the
 * same amount. A refund is not part of the scheme.
 */
export const OVER_CAP_SETTLEMENT_SENTENCE =
  "The 402 amount is the price signed — settlement equals the quote, with no refund in the exact scheme; a refund would be a separate transfer, which the scheme does not do.";

/** The board/market-page heading beside the price band. */
export const OVER_CAP_RULE_HEADLINE =
  "A documented cap is a buyer warning, not a price change — the 402 amount is the price signed";

export interface DocumentedCap {
  /** Host only, lowercase, no port. */
  host: string;
  /** Path only, no query string. */
  path: string;
  /** The request body field the seller documents a maximum for. */
  field: string;
  /** The documented maximum. */
  cap: number;
  /** The seller's own wording for the limit, where the 402 or its docs give one. */
  documentedAs: string;
  /** The quote R822 measured for this route (its sample request). */
  measuredQuote: { at: number; atomic: string; usd: string };
  /** The quote a request above the cap still receives; measured by R822 or the 2026-12-26 re-read. */
  overCapQuote: { at: number; atomic: string; usd: string; readOn: string };
  /** A dated note where the route's pricing past the cap is not what the row assumed. */
  note?: string;
  source: string;
  sourceDate: string;
}

/**
 * The dated documented-cap table (#1854).
 *
 * Keyed by host/path/field; a URL that is not in this table is not warned about. The caps are the
 * seller's documentation, not a number this project chooses, so they are read from R822 and dated.
 */
export const DOCUMENTED_CAPS: readonly DocumentedCap[] = Object.freeze([
  {
    host: "x402.orthogonal.com",
    path: "/scrapegraphai/api/search",
    field: "numResults",
    cap: 20,
    documentedAs: 'numResults "1-20, default 3" (the 402 bazaar input schema, read 2026-12-26)',
    measuredQuote: { at: 200, atomic: "2000000", usd: "$2.00" },
    overCapQuote: { at: 200, atomic: "2000000", usd: "$2.00", readOn: OVER_CAP_SOURCE_DATE },
    source: OVER_CAP_SOURCE,
    sourceDate: OVER_CAP_SOURCE_DATE,
  },
  {
    host: "x402.orthogonal.com",
    path: "/tavily/map",
    field: "limit",
    cap: 100,
    documentedAs: "limit 100 (documented Tavily limit)",
    measuredQuote: { at: 200, atomic: "200000", usd: "$0.20" },
    overCapQuote: { at: 200, atomic: "200000", usd: "$0.20", readOn: OVER_CAP_SOURCE_DATE },
    source: OVER_CAP_SOURCE,
    sourceDate: OVER_CAP_SOURCE_DATE,
  },
  {
    host: "x402.orthogonal.com",
    path: "/crustdata/person/search",
    field: "limit",
    cap: 1000,
    documentedAs: "limit max 1000 (Crustdata per-result pricing)",
    measuredQuote: { at: 200, atomic: "1875000", usd: "$1.875" },
    overCapQuote: { at: 2000, atomic: "9375000", usd: "$9.375", readOn: OVER_CAP_REREAD_DATE },
    note:
      "R822 measured limit=200 -> $1.875, which is below the documented cap of 1000 (the row's '$1.875 above 1000' is not what the wire says); " +
      "a live re-read on 2026-12-26 measured limit=1000, 1001 and 2000 all at $9.375, so this seller's price reaches its ceiling at the cap while the body field can still exceed it.",
    source: OVER_CAP_SOURCE,
    sourceDate: OVER_CAP_SOURCE_DATE,
  },
]);

export interface OverCapCheckInput {
  /** The 402's resource URL (or the request URL); matched by host and path. */
  url: string;
  /** The request body as sent (JSON string, parsed object, URLSearchParams or bytes). */
  body?: unknown;
  /** The 402's quoted amount in atomic units, e.g. `accepts[i].amount` or `maxAmountRequired`. */
  amountAtomic?: string | number | bigint | null;
  /** Decimals of the quote's asset. Defaults to 6 (USDC). */
  decimals?: number;
}

export interface OverCapWarning {
  code: "over_documented_cap";
  host: string;
  path: string;
  field: string;
  value: number;
  cap: number;
  amountAtomic: string | null;
  amountUsd: string | null;
  /** The sentence a buyer sees: names field, value, cap, the quoted amount and the dated source. */
  message: string;
  source: string;
  sourceDate: string;
}

/** Strip a trailing slash so `/path` and `/path/` match the same table row. */
function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.replace(/\/+$/, "") : pathname;
}

function targetFor(url: string): { host: string; path: string } | null {
  try {
    const parsed = new URL(url);
    return { host: parsed.host.toLowerCase(), path: normalizePath(parsed.pathname) };
  } catch {
    return null;
  }
}

/** `2000000` → `$2.00`; `1875000` → `$1.875`; `null` when the quote is unreadable. */
export function formatQuotedUsd(amountAtomic: string | number | bigint | null | undefined, decimals = 6): string | null {
  if (amountAtomic === null || amountAtomic === undefined) return null;
  try {
    const atomic = BigInt(typeof amountAtomic === "bigint" ? amountAtomic : String(amountAtomic));
    if (atomic < 0n) return null;
    const human = atomicToHuman(atomic, decimals);
    const value = Number(human);
    if (!Number.isFinite(value)) return `$${human}`;
    return `$${value.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: Math.min(Math.max(decimals, 2), 20),
    })}`;
  } catch {
    return null;
  }
}

/**
 * Read a request body without consuming a stream: JSON strings, parsed objects, URLSearchParams and
 * bytes are understood; anything else (a ReadableStream, a Blob, FormData) is treated as unknown.
 */
export function parseRequestBody(body: unknown): Record<string, unknown> | null {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") {
    try {
      const parsed: unknown = JSON.parse(body);
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    return Object.fromEntries(body.entries());
  }
  if (typeof Uint8Array !== "undefined" && body instanceof Uint8Array) {
    try {
      return parseRequestBody(new TextDecoder().decode(body));
    } catch {
      return null;
    }
  }
  if (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer) {
    try {
      return parseRequestBody(new TextDecoder().decode(new Uint8Array(body)));
    } catch {
      return null;
    }
  }
  if (typeof body === "object" && !Array.isArray(body)) {
    const proto = Object.getPrototypeOf(body);
    if (proto === Object.prototype || proto === null) return body as Record<string, unknown>;
  }
  return null;
}

/** The table row for a URL and body field, or null when the route is not a documented-cap route. */
export function documentedCapFor(url: string, field?: string): DocumentedCap | null {
  const target = targetFor(url);
  if (!target) return null;
  return (
    DOCUMENTED_CAPS.find(
      (entry) =>
        entry.host === target.host &&
        normalizePath(entry.path) === target.path &&
        (field === undefined || entry.field === field),
    ) ?? null
  );
}

function numericValue(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" && raw.trim() !== "") {
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/**
 * Every over-cap field in this body for this 402 route.
 *
 * Empty when the route is not in the table, the body cannot be read, the field is absent, or the
 * value is at or below the cap. **Never blocks** anything; the caller decides what to show.
 */
export function overCapWarnings(input: OverCapCheckInput): OverCapWarning[] {
  const target = targetFor(input.url);
  if (!target) return [];
  const body = parseRequestBody(input.body);
  if (!body) return [];
  const amountAtomic =
    input.amountAtomic === null || input.amountAtomic === undefined ? null : String(input.amountAtomic);
  const amountUsd = formatQuotedUsd(input.amountAtomic, input.decimals ?? 6);
  const warnings: OverCapWarning[] = [];
  for (const entry of DOCUMENTED_CAPS) {
    if (entry.host !== target.host || normalizePath(entry.path) !== target.path) continue;
    const value = numericValue(body[entry.field]);
    if (value === null || value <= entry.cap) continue;
    const quote = amountUsd === null ? "" : ` (${amountUsd})`;
    warnings.push({
      code: "over_documented_cap",
      host: entry.host,
      path: entry.path,
      field: entry.field,
      value,
      cap: entry.cap,
      amountAtomic,
      amountUsd,
      message:
        `${entry.field}=${value} is above the documented cap of ${entry.cap} for ${entry.host}${entry.path} ` +
        `(${entry.source}, measured ${entry.sourceDate}). ` +
        `The 402 amount${quote} is the price signed — settlement equals the quote, with no refund in the exact ` +
        `scheme; a refund would be a separate transfer, which the scheme does not do.`,
      source: entry.source,
      sourceDate: entry.sourceDate,
    });
  }
  return warnings;
}

/** The first over-cap warning, or null. Convenience for a single capped field. */
export function overCapWarning(input: OverCapCheckInput): OverCapWarning | null {
  return overCapWarnings(input)[0] ?? null;
}

/**
 * The sentence beside the market price band.
 *
 * Derived from the table so the caps, the over-cap quotes, the source and the date cannot drift
 * apart in the copy. `#1854`.
 */
export function overCapRuleSentence(): string {
  const examples = DOCUMENTED_CAPS.map(
    (entry) =>
      `${entry.host}${entry.path} ${entry.field}=${entry.overCapQuote.at} quotes ${entry.overCapQuote.usd} ` +
      `against its documented cap of ${entry.cap}`,
  ).join("; ");
  return (
    `A documented cap is a buyer caution, not a guarantee about the 402: ${examples} (${OVER_CAP_SOURCE}, measured ${OVER_CAP_SOURCE_DATE}; ` +
    `the crustdata over-cap quote was re-read ${OVER_CAP_REREAD_DATE}). ` +
    `${OVER_CAP_SETTLEMENT_SENTENCE} The guard warns when a body field is above the cap; it never clamps the price.`
  );
}
