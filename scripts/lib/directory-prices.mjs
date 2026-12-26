/**
 * A directory price is a dated quote, not the price: the live 402 is the authority (#1910 / R833).
 *
 * R833 probed two directories and found the flat number right for fixed-price endpoints and wrong
 * exactly where the quote moves:
 *
 *   - `orth-predictleads` advertised $0.04 flat, the live 402 quoted $0.872 on a placeholder path
 *     (R675 measured 0.0436–13.08 across bodies) — a dynamic price, stale by design;
 *   - `agent402.tools` advertised $0.002, the live 402 quoted $0.001 — a fixed price that changed.
 *
 * So every row stores **`quotedAt`** (when this price was last read) and **`dynamic`** (the quote
 * depends on the request), and a check compares the fixed number with the live challenge. A dynamic
 * row never renders a flat amount; it renders {@link DYNAMIC_LABEL}. A fixed row whose number differs
 * from its live 402 is a failure, not a rounding difference.
 *
 * Pure and offline: the network half is `scripts/refresh-directory-prices.mjs`.
 */

/** What a dynamic row shows instead of a number. The 402 is the authority, so the row points at it. */
export const DYNAMIC_LABEL = "live price varies — check the 402";

/** Verdicts a row's live read can carry. `unreadable` keeps its cause; it is never a price. */
export const LIVE_VERDICTS = Object.freeze(["agrees", "mismatch", "refreshed", "varies", "unreadable"]);

/** A path segment that is a parameter rather than a value: `:address`, `{coin}`, `[id]`. */
const PLACEHOLDER = /^(?::[A-Za-z_][\w-]*|\{[^}]+\}|\[[^\]]+\])$/;

/** True when the resource URL has a placeholder segment, so the seller quotes per request. */
export function hasPlaceholder(resource) {
  if (typeof resource !== "string") return false;
  try {
    const url = new URL(resource);
    return url.pathname.split("/").some((segment) => PLACEHOLDER.test(segment));
  } catch {
    return false;
  }
}

/** The path with each placeholder replaced by `values[i % values.length]` (or `1`). */
export function concretize(resource, values = ["1"]) {
  const url = new URL(resource);
  url.pathname = url.pathname
    .split("/")
    .map((segment) => (PLACEHOLDER.test(segment) ? String(values.shift() ?? "1") : segment))
    .join("/");
  return url.toString();
}

/** USDC is six decimals on every chain this directory reads. An unknown asset is not converted. */
const SIX_DECIMAL_ASSETS = new Set([
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // Base USDC
  "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", // Polygon USDC
  "0xaf88d065e77c8cc2239327c5edb3a432268e5831", // Arbitrum USDC
  "0x754704bc059f8c67012fed69bc8a327a5aafb603", // eip155:143 USDC
  "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e", // Avalanche USDC
  "0xe15fc38f6d8c56af0dc9e1d7b3b4f6b0b9c0a3a4", // eip155:1329 (recorded, unverified)
]);

/**
 * The USD amount from an accepts[] list, keeping only entries whose asset has a known 6-decimal
 * scale. Returns `{ amountAtomic, amountUsd, network, asset }` for the first such entry, else null.
 * A challenge that quotes only an unknown asset is unreadable as USD, never $0.
 */
export function amountFromAccepts(accepts) {
  for (const accept of Array.isArray(accepts) ? accepts : []) {
    const asset = String(accept?.asset ?? "").toLowerCase();
    const raw = accept?.maxAmountRequired ?? accept?.amount ?? null;
    if (!SIX_DECIMAL_ASSETS.has(asset) || typeof raw !== "string" || !/^\d+$/.test(raw)) continue;
    return {
      amountAtomic: raw,
      amountUsd: Number(raw) / 1_000_000,
      network: accept?.network ?? null,
      asset: accept?.asset ?? null,
    };
  }
  return null;
}

/** Micro-USD, the comparison unit; a floating-point equality on dollars is not a check. */
export function microUsd(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1_000_000) : null;
}

/**
 * The verdict for one live read, decided by the numbers.
 *
 * `dynamic` wins: a moving quote cannot agree or mismatch a single number. A readable fixed amount
 * that differs is `mismatch` (the caller may refresh it and record `refreshed`); an unreadable probe
 * is `unreadable` with its cause.
 */
export function verdictFor({ dynamic, directoryUsd, liveUsd, readable = true, refreshed = false }) {
  if (!readable || liveUsd === null || liveUsd === undefined) return "unreadable";
  if (dynamic) return "varies";
  if (microUsd(directoryUsd) === microUsd(liveUsd)) return "agrees";
  return refreshed ? "refreshed" : "mismatch";
}

const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value));
const isUsd = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Every reason a directory snapshot's prices are not honest, offline.
 *
 * Rules (each names the row and the field):
 *  1. every row carries a dated `quotedAt` and a boolean `dynamic`;
 *  2. every row carries one `live` read, dated, with a verdict from {@link LIVE_VERDICTS};
 *  3. a dynamic row has evidence (a placeholder path, or two probes that disagree) and never agrees;
 *  4. a fixed row with a readable live amount must equal it (micro-USD), and `quotedAt` is that read;
 *  5. a fixed row without a readable amount names its cause and makes no price claim from it;
 *  6. a row's `live.amountUsd` is the stored atomic amount / 1e6, never a second number.
 *
 * Returns an array of strings; empty means the snapshot is clean.
 */
export function validateDirectoryPrices(snapshot) {
  const problems = [];
  const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
  if (rows.length === 0) problems.push("snapshot has no rows");
  for (const row of rows) {
    const where = `row ${row?.host ?? "?"} ${row?.resource ?? "?"}`;
    if (!isDate(row?.quotedAt)) problems.push(`${where}: no dated quotedAt`);
    if (typeof row?.dynamic !== "boolean") problems.push(`${where}: dynamic is not a boolean`);
    const live = row?.live;
    if (!live || typeof live !== "object") {
      problems.push(`${where}: no live read`);
      continue;
    }
    if (!isDate(live.readAt)) problems.push(`${where}: live read is undated`);
    if (!LIVE_VERDICTS.includes(live.verdict)) problems.push(`${where}: live verdict "${live.verdict}" is not one of ${LIVE_VERDICTS.join(", ")}`);
    const probes = Array.isArray(live.probes) ? live.probes : [];
    if (probes.length < 2) problems.push(`${where}: the live read has no two probes, so a moving quote cannot be told from a fixed one`);
    const amounts = probes.map((probe) => microUsd(probe?.amountUsd)).filter((value) => value !== null);
    const readable = amounts.length > 0;
    const liveUsd = readable ? amounts[0] / 1_000_000 : null;
    if (readable && new Set(amounts).size > 1 && row?.dynamic !== true) {
      problems.push(`${where}: two probes quote ${amounts.map((micro) => `$${micro / 1_000_000}`).join(" vs ")} but the row is not marked dynamic`);
    }
    if (row?.dynamic === true) {
      if (!hasPlaceholder(row?.resource) && new Set(amounts).size <= 1) {
        problems.push(`${where}: marked dynamic with no placeholder path and no differing probe`);
      }
      if (live.verdict !== "varies") problems.push(`${where}: dynamic row's verdict is "${live.verdict}", not varies`);
      if (live.verdict === "agrees") problems.push(`${where}: a dynamic row claims it agrees with one number`);
      continue;
    }
    if (readable) {
      if (microUsd(row?.priceUsd) !== amounts[0]) {
        problems.push(`${where}: directory says $${row?.priceUsd} but the live 402 says $${amounts[0] / 1_000_000} — stale fixed price`);
      }
      if (live.verdict !== "agrees" && live.verdict !== "refreshed") {
        problems.push(`${where}: readable fixed price has verdict "${live.verdict}"`);
      }
      if (isDate(live.readAt) && String(row?.quotedAt).slice(0, 10) !== live.readAt.slice(0, 10)) {
        problems.push(`${where}: quotedAt ${row?.quotedAt} is not the live read ${live.readAt}`);
      }
    } else {
      if (live.verdict !== "unreadable") problems.push(`${where}: no readable amount but verdict is "${live.verdict}"`);
      if (!live.cause) problems.push(`${where}: unreadable live read names no cause`);
    }
    if (live.amountUsd !== null && live.amountUsd !== undefined) {
      if (!isUsd(live.amountUsd)) problems.push(`${where}: live amount is not a non-negative number`);
      else if (live.amountAtomic && microUsd(live.amountUsd) !== Number(live.amountAtomic) / 1) {
        // amountAtomic is in the asset's base units; for the 6-decimal assets kept here that is micro-USD.
        problems.push(`${where}: live amountUsd ${live.amountUsd} is not amountAtomic ${live.amountAtomic} / 1e6`);
      }
    }
  }
  return problems;
}

/** What a row's price cell says: the varies label for a dynamic row, the dated quote otherwise. */
export function priceCellText(row) {
  if (row?.dynamic === true) return `${DYNAMIC_LABEL} (quoted ${String(row?.quotedAt ?? "undated").slice(0, 10)})`;
  return `$${Number(row?.priceUsd ?? 0).toFixed(4)} quoted ${String(row?.quotedAt ?? "undated").slice(0, 10)}`;
}
