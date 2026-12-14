/**
 * The spend ledger's writer, reader and validator (#1224).
 *
 * **The problem this solves:** `session-pulse` printed `Spend: n/a` because the money gate had no meter. The gate is
 * real — every lane's model call is paid — but the provider only sees an API key, so it cannot say which lane spent
 * the money. The caller writes the row, and `bin/paid-call.mjs` is the caller that does it.
 *
 * **The two facts this module exists to keep apart:** `usd: null` means "recorded, price unknown" and `usd: 0` means
 * "the provider's own window quoted a free call". A total that turns the first into the second is the defect the row
 * was filed against. `unpriced` is mandatory whenever `usd` is null, and a zero with an unknown window is a validation
 * failure rather than a cheap call.
 *
 * **The rate is the provider's, not ours.** `windowFromPricing` copies the per-token rates and the schedule window out
 * of the gateway's `/v1/models` response at the instant of the call. A constant in this file would be a stale rule by
 * the next schedule change (rule 28). The gateway's own invoice/credits remain the truth; this is our meter.
 *
 * The ledger is append-only JSONL: one object per line, no update or delete path. A correction is a later row that
 * says so, not an edit to a row someone may already have summed.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = resolve(HERE, "..", "..");
export const DEFAULT_LEDGER = resolve(REPO_ROOT, "docs/state/spend.jsonl");
export const DEFAULT_CAP_USD = 20;
export const DEFAULT_MODELS_URL = "https://apis.opengateway.ai/v1/models";
export const DEFAULT_CREDITS_URL = "https://apis.opengateway.ai/v1/credits";

/** Who called. The provider cannot tell us; the caller must. */
export const CALLERS = ["subagent", "research", "operator", "system", "backfill"];
export const REPOS = ["paystage", "ops"];

/** A `window.source` that carries a rate we may price with. `EXPIRED` and `UNKNOWN` are recorded, never priced. */
export const LIVE_WINDOW_SOURCES = ["LIST", "SCHEDULE_FIXED", "SCHEDULE_PERCENT", "FREE"];
export const WINDOW_SOURCES = [...LIVE_WINDOW_SOURCES, "UNKNOWN", "EXPIRED"];

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** Resolve the ledger from an explicit path, `SPEND_LEDGER`, or the repo default. */
export function ledgerPath(explicit = null) {
  return resolve(explicit ?? process.env.SPEND_LEDGER ?? DEFAULT_LEDGER);
}

export function isIso(value) {
  return typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value));
}

/** A finite number, or null. An empty string is null, not zero — the defect this ledger exists to avoid. */
export function asNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A non-negative integer, or null. Token counts are counts, never floats. */
export function asInteger(value) {
  const n = asNumber(value);
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
}

/** The window we could not price: present, named, and explicitly unknown. Never omitted and never zeroed. */
export function unknownWindow(reason, { at = new Date().toISOString(), sourceUrl = DEFAULT_MODELS_URL } = {}) {
  return {
    source: "UNKNOWN",
    discount_percent: null,
    until: null,
    rates: null,
    list: null,
    read_at: isIso(at) ? at : new Date(at).toISOString(),
    source_url: sourceUrl,
    unpriced_reason: reason,
  };
}

/**
 * Copy the live pricing window out of a gateway model's `pricing` block.
 *
 * The block is the provider's own statement: effective `prompt`/`completion`/`input_cache_read` per-token rates,
 * `source` (`LIST`, `SCHEDULE_FIXED`, `SCHEDULE_PERCENT`), an optional `discount_percent` and `until`, and an optional
 * `next` window. A `next` that has already started is followed, so a call made after a schedule boundary is priced at
 * the new window rather than yesterday's. If the published window has ended and the catalogue names no successor, the
 * row is `EXPIRED` and unpriced — a stale rate is exactly what rule 28 forbids.
 */
export function windowFromPricing(pricing, { at = new Date().toISOString(), sourceUrl = DEFAULT_MODELS_URL } = {}) {
  const readAt = isIso(at) ? at : new Date(at).toISOString();
  const unknown = (why, extra = {}) => ({ ...unknownWindow(why, { at: readAt, sourceUrl }), ...extra });

  if (!pricing || typeof pricing !== "object") return unknown("the gateway catalogue carries no pricing block for this model");

  const t = Date.parse(readAt);
  const rootList = pricing.list && typeof pricing.list === "object" ? pricing.list : null;
  let p = pricing;
  let guard = 0;
  while (p.next && typeof p.next === "object" && isIso(p.next.at) && Date.parse(p.next.at) <= t && guard++ < 8) {
    p = p.next;
  }

  const rates = {
    prompt: asNumber(p.prompt),
    completion: asNumber(p.completion),
    input_cache_read: asNumber(p.input_cache_read) ?? asNumber(p.prompt),
  };
  const ratesOk =
    rates.prompt !== null &&
    rates.completion !== null &&
    rates.prompt >= 0 &&
    rates.completion >= 0 &&
    (rates.input_cache_read === null || rates.input_cache_read >= 0);

  const list = {
    prompt: asNumber(rootList?.prompt ?? p.prompt),
    completion: asNumber(rootList?.completion ?? p.completion),
    input_cache_read: asNumber(rootList?.input_cache_read ?? p.input_cache_read ?? p.prompt),
  };
  const until = isIso(p.until) ? p.until : null;
  const nextStarted = Boolean(p.next && isIso(p.next.at) && Date.parse(p.next.at) <= t);
  const expired = until !== null && t >= Date.parse(until) && !nextStarted;
  const rawSource = String(p.source ?? (ratesOk ? "LIST" : "UNKNOWN"));
  const source = expired ? "EXPIRED" : WINDOW_SOURCES.includes(rawSource) ? rawSource : "UNKNOWN";

  if (!ratesOk) return unknown("the gateway's pricing block has no finite non-negative per-token prompt/completion rate", { source, until });

  return {
    source,
    discount_percent: asNumber(p.discount_percent),
    until,
    rates,
    list,
    read_at: readAt,
    source_url: sourceUrl,
  };
}

/**
 * `usd` for one response, from the response's own `usage` and the window's per-token rates.
 *
 * Cached prompt tokens are discounted at `input_cache_read` when the window carries it. The result is rounded to
 * 12 significant digits — six decimals is too coarse for the gateway's cheapest models, where a real call can round to
 * zero and look free. A positive cost is never rounded to `0`; it is `null` only if the arithmetic underflows.
 */
export function computeUsd(usage, window) {
  if (!window || typeof window !== "object") return { usd: null, unpriced: "the row has no pricing window" };
  if (!LIVE_WINDOW_SOURCES.includes(window.source)) {
    return { usd: null, unpriced: `window source ${window.source ?? "(missing)"} is not a live priced window` };
  }
  if (!window.rates || typeof window.rates !== "object") {
    return { usd: null, unpriced: "the pricing window has no per-token rates" };
  }

  const prompt = asInteger(usage?.prompt_tokens);
  const completion = asInteger(usage?.completion_tokens);
  if (prompt === null || completion === null) return { usd: null, unpriced: "the response has no usable usage block" };

  const cachedRaw = asInteger(usage?.prompt_tokens_details?.cached_tokens) ?? 0;
  const cached = Math.max(0, Math.min(cachedRaw, prompt));
  const rateIn = asNumber(window.rates.prompt);
  const rateOut = asNumber(window.rates.completion);
  const rateCache = asNumber(window.rates.input_cache_read) ?? rateIn;
  if (rateIn === null || rateOut === null || rateIn < 0 || rateOut < 0 || rateCache === null || rateCache < 0) {
    return { usd: null, unpriced: "the pricing window has no finite non-negative per-token rate" };
  }

  const raw = (prompt - cached) * rateIn + cached * rateCache + completion * rateOut;
  if (!Number.isFinite(raw) || raw < 0) return { usd: null, unpriced: "the computed cost is not a finite non-negative number" };
  /* Twelve significant digits keeps a real sub-cent cost that six decimals would round to zero. `usd` is null only
   * when the arithmetic underflows to zero, never merely because the display is short. */
  const usd = Number(raw.toPrecision(12));
  if (raw > 0 && usd === 0) {
    return { usd: null, unpriced: `below the ledger's floating-point resolution (raw ${raw})` };
  }
  return { usd, unpriced: null };
}

/**
 * Build one row. `window` is always present; `unpriced` is present exactly when `usd` is null. Tokens are copied from
 * the response and never estimated; if the response carries no usage block they are null and the row is unpriced.
 */
export function makeRow({
  at = new Date().toISOString(),
  model,
  provider = "opengateway",
  usage = null,
  window = null,
  caller = "subagent",
  callId,
  repo = "paystage",
  requestId = null,
  note = null,
} = {}) {
  const priced = computeUsd(usage, window);
  const providerUsd = asNumber(usage?.cost);
  const usd = providerUsd ?? priced.usd;
  const unpriced = usd === null ? priced.unpriced : null;
  const prompt = asInteger(usage?.prompt_tokens);
  const completion = asInteger(usage?.completion_tokens);
  const cached = asInteger(usage?.prompt_tokens_details?.cached_tokens);

  const row = {
    at,
    model,
    provider,
    window: window ?? unknownWindow("no pricing window was resolved", { at }),
    prompt_tokens: prompt,
    completion_tokens: completion,
    cached_tokens: cached ?? (prompt !== null ? 0 : null),
    usd,
    caller,
    call_id: callId,
    repo,
  };
  if (providerUsd !== null) {
    row.provider_usd = providerUsd;
    if (priced.usd !== null) row.computed_usd = priced.usd;
    else row.pricing_note = "the provider's usage.cost was used because the catalogue window could not price the call";
  }
  if (unpriced) row.unpriced = unpriced;
  if (requestId) row.request_id = requestId;
  if (note) row.note = note;

  const errors = validateRow(row);
  if (errors.length) throw new Error(`spend-ledger: refusing an invalid row: ${errors.join("; ")}`);
  return row;
}

/**
 * Validate one row. Every failure is returned, not thrown: a ledger with three bad rows should name three, because a
 * check that stops at the first is a check someone fixes one row at a time.
 */
export function validateRow(row, { line = null } = {}) {
  const errors = [];
  const fail = (message) => errors.push(line === null ? message : `line ${line}: ${message}`);

  if (!row || typeof row !== "object" || Array.isArray(row)) {
    fail("the row is not a JSON object");
    return errors;
  }

  if (!isIso(row.at)) fail("at is missing or not an ISO-8601 UTC timestamp");
  if (typeof row.model !== "string" || row.model.trim() === "") fail("model is missing");
  if (typeof row.provider !== "string" || row.provider.trim() === "") fail("provider is missing");

  let windowMissing = false;
  if (!row.window || typeof row.window !== "object" || Array.isArray(row.window)) {
    fail("window is missing — the pricing window that was live is required");
    windowMissing = true;
  } else {
    const w = row.window;
    if (!WINDOW_SOURCES.includes(w.source)) {
      fail(`window.source ${JSON.stringify(w.source)} is not one of ${WINDOW_SOURCES.join(", ")}`);
    }
    if (!isIso(w.read_at)) fail("window.read_at is missing or not an ISO-8601 UTC timestamp");
    if (typeof w.source_url !== "string" || !/^https?:\/\//.test(w.source_url)) {
      fail("window.source_url is missing or not an http(s) URL");
    }
    if (w.until !== null && w.until !== undefined && !isIso(w.until)) {
      fail("window.until is not null or an ISO-8601 UTC timestamp");
    }
    if (w.discount_percent !== null && w.discount_percent !== undefined && asNumber(w.discount_percent) === null) {
      fail("window.discount_percent is not a number or null");
    }
    if (LIVE_WINDOW_SOURCES.includes(w.source) || w.source === "EXPIRED") {
      if (!w.rates || typeof w.rates !== "object" || Array.isArray(w.rates)) {
        fail("window.rates is missing for a priced window");
      } else {
        for (const key of ["prompt", "completion"]) {
          const n = asNumber(w.rates[key]);
          if (n === null || n < 0) fail(`window.rates.${key} is not a finite non-negative number`);
        }
        if (w.rates.input_cache_read !== undefined && w.rates.input_cache_read !== null) {
          const n = asNumber(w.rates.input_cache_read);
          if (n === null || n < 0) fail("window.rates.input_cache_read is not a finite non-negative number");
        }
      }
    }
  }

  const prompt = row.prompt_tokens;
  const completion = row.completion_tokens;
  const cached = row.cached_tokens;
  if (prompt !== null && prompt !== undefined && asInteger(prompt) === null) {
    fail("prompt_tokens is not a non-negative integer or null");
  }
  if (completion !== null && completion !== undefined && asInteger(completion) === null) {
    fail("completion_tokens is not a non-negative integer or null");
  }
  if (cached !== null && cached !== undefined && asInteger(cached) === null) {
    fail("cached_tokens is not a non-negative integer or null");
  }
  if (asInteger(cached) !== null && asInteger(prompt) !== null && asInteger(cached) > asInteger(prompt)) {
    fail("cached_tokens is greater than prompt_tokens");
  }

  if (row.usd !== null && row.usd !== undefined) {
    const n = asNumber(row.usd);
    if (n === null || n < 0) fail("usd is not a finite non-negative number or null");
  }
  const providerUsd =
    row.provider_usd === null || row.provider_usd === undefined ? null : asNumber(row.provider_usd);
  if (row.provider_usd !== null && row.provider_usd !== undefined && (providerUsd === null || providerUsd < 0)) {
    fail("provider_usd is not a finite non-negative number");
  }
  const computedUsd =
    row.computed_usd === null || row.computed_usd === undefined ? null : asNumber(row.computed_usd);
  if (row.computed_usd !== null && row.computed_usd !== undefined && (computedUsd === null || computedUsd < 0)) {
    fail("computed_usd is not a finite non-negative number");
  }

  if (!CALLERS.includes(row.caller)) fail(`caller ${JSON.stringify(row.caller)} is not one of ${CALLERS.join(", ")}`);
  if (typeof row.call_id !== "string" || row.call_id.trim() === "") fail("call_id is missing");
  if (!REPOS.includes(row.repo)) fail(`repo ${JSON.stringify(row.repo)} is not one of ${REPOS.join(", ")}`);

  const usdIsNull = row.usd === null || row.usd === undefined;
  if (usdIsNull) {
    if (providerUsd !== null) fail("provider_usd is present but usd is null; the provider's own cost is a price");
    if (typeof row.unpriced !== "string" || row.unpriced.trim() === "") {
      fail("usd is null but the row carries no unpriced reason — null is a fact that must be explained");
    }
    if (row.window && LIVE_WINDOW_SOURCES.includes(row.window.source) && row.window.rates) {
      if (asInteger(prompt) !== null && asInteger(completion) !== null) {
        fail("usd is null but the row has tokens and a live pricing window; compute it or say why it cannot be priced");
      }
    }
    return errors;
  }

  if (windowMissing) return errors;

  if (providerUsd !== null && Math.abs(Number(row.usd) - providerUsd) > 1e-9) {
    fail(`usd ${row.usd} does not equal the provider's own cost ${providerUsd}`);
  }
  if (providerUsd !== null && computedUsd !== null && providerUsd > 0) {
    const pct = (Math.abs(computedUsd - providerUsd) / providerUsd) * 100;
    if (pct > 5) {
      fail(`the window's arithmetic ($${computedUsd}) disagrees with the provider's own cost ($${providerUsd}) by ${pct.toFixed(2)}%`);
    }
  }
  if (row.window && (row.window.source === "UNKNOWN" || row.window.source === "EXPIRED")) {
    const providerPriced =
      providerUsd !== null &&
      Number(row.usd) === providerUsd &&
      typeof row.pricing_note === "string" &&
      row.pricing_note.trim() !== "";
    if (!providerPriced) {
      fail(`usd is ${row.usd} but the window source is ${row.window.source}; an unknown or expired window must be unpriced (null)`);
    }
  }

  const expected = computeUsd(
    {
      prompt_tokens: prompt,
      completion_tokens: completion,
      prompt_tokens_details: { cached_tokens: cached ?? 0 },
    },
    row.window,
  );
  if (providerUsd !== null) {
    if (computedUsd !== null) {
      if (expected.usd === null) {
        fail(`computed_usd is ${computedUsd} but it cannot be recomputed from the row's window: ${expected.unpriced}`);
      } else if (Math.abs(computedUsd - expected.usd) > Math.max(1e-9, expected.usd * 1e-6)) {
        fail(`computed_usd ${computedUsd} disagrees with the window's own ${expected.usd}`);
      }
    }
  } else if (expected.usd === null) {
    fail(`usd is ${row.usd} but it cannot be recomputed from the row's window: ${expected.unpriced}`);
  } else if (Number(row.usd) === 0 && expected.usd > 0) {
    fail(`usd is 0 but the row's window computes ${expected.usd}; a zero that should be null or priced`);
  } else if (Math.abs(Number(row.usd) - expected.usd) > Math.max(1e-9, expected.usd * 1e-6)) {
    fail(`usd ${row.usd} disagrees with the computed ${expected.usd} from the row's window`);
  }

  return errors;
}

/** Read the ledger. A missing file is empty and exists:false; an unreadable or malformed line is a named error. */
export function readLedger(path = DEFAULT_LEDGER) {
  const resolved = ledgerPath(path);
  if (!existsSync(resolved)) return { path: resolved, exists: false, rows: [], errors: [], text: "" };

  const text = readFileSync(resolved, "utf8");
  const rows = [];
  const errors = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      const row = JSON.parse(line);
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("not a JSON object");
      rows.push({ ...row, _line: index + 1 });
    } catch (error) {
      errors.push(`line ${index + 1}: invalid JSON (${error.message})`);
    }
  });
  return { path: resolved, exists: true, rows, errors, text };
}

/** Append one row. Append-only, one write, fsync'd so a crash does not leave a half-line someone later sums. */
export function appendRow(path, row) {
  const resolved = ledgerPath(path);
  const errors = validateRow(row);
  if (errors.length) throw new Error(`spend-ledger: refusing to append an invalid row: ${errors.join("; ")}`);

  mkdirSync(dirname(resolved), { recursive: true });
  const line = `${JSON.stringify(row)}\n`;
  const fd = openSync(resolved, "a");
  try {
    writeSync(fd, line);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return { path: resolved, row, bytes: Buffer.byteLength(line) };
}

/** Every parse and row error in one list, with line numbers. */
export function validateLedger({ rows = [], errors = [] } = {}) {
  const out = [...errors];
  for (const row of rows) out.push(...validateRow(row, { line: row._line ?? null }));
  return out;
}

/** Dollars, with enough places that a sub-cent day does not read as nothing and a cent does not read as more than it is. */
export function formatUsd(usd) {
  const n = asNumber(usd);
  if (n === null || n === 0) return "0.00";
  if (n < 0.01) {
    const s = n.toFixed(9).replace(/0+$/, "").replace(/\.$/, "");
    return s.includes(".") ? s : `${s}.00`;
  }
  return n.toFixed(2);
}

export function formatPct(pct) {
  const n = asNumber(pct);
  if (n === null) return "n/a";
  if (n === 0) return "0";
  if (n < 1) return n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return n.toFixed(1).replace(/\.0$/, "");
}

/** The one Spend line. `n priced of m` is not decoration: it says what the total includes. */
export function pulseLine({
  exists = true,
  usd = 0,
  priced = 0,
  calls = 0,
  unpriced = 0,
  cap = DEFAULT_CAP_USD,
  capPct = null,
  overCap = false,
} = {}) {
  const capText = `cap $${Number(cap)}/mo`;
  if (!exists) return `Spend: n/a (no spend ledger) · ${capText}`;
  if (calls === 0) return `Spend: $0.00 today (0 priced of 0 calls, 0 unpriced) · ${capText} (0%)`;
  if (priced === 0) return `Spend: unknown today (0 priced of ${calls} calls, ${unpriced} unpriced) · ${capText} (n/a%)`;
  const over = overCap ? " · over cap" : "";
  return `Spend: $${formatUsd(usd)} today (${priced} priced of ${calls} calls, ${unpriced} unpriced) · ${capText} (${formatPct(capPct)}%)${over}`;
}

/** Today's total, the count of priced rows, and the line the state block should print. */
export function summarize(rows, { now = new Date(), day = null, capUsd = DEFAULT_CAP_USD, exists = true } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const date = day ?? at.toISOString().slice(0, 10);
  const today = rows.filter((row) => String(row.at ?? "").slice(0, 10) === date);
  const pricedRows = today.filter((row) => typeof row.usd === "number" && Number.isFinite(row.usd));
  const usd = Math.round(pricedRows.reduce((sum, row) => sum + Number(row.usd), 0) * 1e9) / 1e9;
  const unpriced = today.length - pricedRows.length;
  const cap = Number(capUsd);
  const capPct = Number.isFinite(cap) && cap > 0 ? (usd / cap) * 100 : null;
  const overCap = Number.isFinite(cap) && cap > 0 && usd > cap;
  return {
    day: date,
    usd,
    priced: pricedRows.length,
    calls: today.length,
    unpriced,
    cap,
    cap_pct: capPct,
    over_cap: overCap,
    line: pulseLine({ exists, usd, priced: pricedRows.length, calls: today.length, unpriced, cap, capPct, overCap }),
  };
}

/** Parse the total out of a Spend line. `n/a` and `unknown` are honest nulls, not zeros. */
export function parsePulseUsd(line) {
  if (typeof line !== "string" || line.trim() === "") return { ok: false, usd: null, reason: "the pulse line is empty" };
  const text = line.trim();
  const match = /^Spend:\s*\$([0-9]+(?:\.[0-9]+)?)/i.exec(text);
  if (match) {
    const usd = Number(match[1]);
    return Number.isFinite(usd) ? { ok: true, usd, reason: null } : { ok: false, usd: null, reason: "the pulse total is not a finite number" };
  }
  if (/^Spend:\s*(?:n\/a|unknown)\b/i.test(text)) return { ok: true, usd: null, reason: null };
  return { ok: false, usd: null, reason: "the pulse line carries no dollar total" };
}

/** The day total a pulse prints must equal the day total the ledger computes, and the cap must be named. */
export function comparePulse(summary, line) {
  const errors = [];
  const parsed = parsePulseUsd(line);
  if (!parsed.ok) return [parsed.reason];

  if (summary.calls === 0) {
    if (parsed.usd !== null && parsed.usd !== 0) {
      errors.push(`the pulse reports $${parsed.usd} today but the ledger has no rows for ${summary.day}`);
    }
    return errors;
  }

  if (!/cap \$[0-9]/i.test(line)) errors.push("the pulse line does not name the cap");
  if (summary.priced > 0 && !/%\)/.test(line)) errors.push("the pulse line does not print the cap percentage");

  if (summary.priced === 0) {
    if (parsed.usd !== null) errors.push(`the ledger has ${summary.calls} unpriced calls today but the pulse reports $${parsed.usd}`);
    return errors;
  }

  if (parsed.usd === null) {
    errors.push(`the ledger has $${summary.usd} today but the pulse reports no total`);
    return errors;
  }
  const tolerance = Math.max(1e-9, Math.abs(summary.usd) * 1e-6);
  if (Math.abs(parsed.usd - summary.usd) > tolerance) {
    errors.push(`the pulse reports $${parsed.usd} today but the ledger sums to $${summary.usd}`);
  }
  return errors;
}

/**
 * Reconcile a window of the ledger against a provider-owned number (the gateway's credits delta, or a usage figure
 * copied from its dashboard) within 5%. A disagreement is a finding, not something to round away.
 */
export function reconcile({ rows, since, until = null, providerUsd, tolerancePct = 5 }) {
  const from = Date.parse(since);
  const to = until ? Date.parse(until) : Infinity;
  if (!Number.isFinite(from)) return { ok: false, reason: "since is not an ISO-8601 timestamp" };
  if (until && !Number.isFinite(to)) return { ok: false, reason: "until is not an ISO-8601 timestamp" };

  const selected = rows.filter((row) => {
    const t = Date.parse(row.at);
    return Number.isFinite(t) && t >= from && t <= to;
  });
  const priced = selected.filter((row) => typeof row.usd === "number" && Number.isFinite(row.usd));
  const ledgerUsd = Math.round(priced.reduce((sum, row) => sum + Number(row.usd), 0) * 1e9) / 1e9;
  const provider = asNumber(providerUsd);
  if (provider === null || provider < 0) return { ok: false, reason: "provider usd is not a finite non-negative number" };

  const diff = Math.abs(ledgerUsd - provider);
  const diffPct = provider === 0 ? (ledgerUsd === 0 ? 0 : Infinity) : (diff / provider) * 100;
  const ok = diffPct <= tolerancePct;
  return {
    ok,
    ledger_usd: ledgerUsd,
    provider_usd: provider,
    diff_usd: Math.round(diff * 1e9) / 1e9,
    diff_pct: Number.isFinite(diffPct) ? Math.round(diffPct * 100) / 100 : null,
    tolerance_pct: tolerancePct,
    rows: selected.length,
    priced: priced.length,
    since,
    until,
    reason: ok ? null : `ledger $${ledgerUsd} vs provider $${provider} (${Number.isFinite(diffPct) ? diffPct.toFixed(2) : "infinite"}% > ${tolerancePct}%)`,
  };
}

/**
 * The provider's own per-call costs for a window, when every selected row carries one. This is the strongest
 * reconciliation the ledger can do without a usage-history endpoint: it compares our arithmetic with the number the
 * gateway put in the same response, not with a shared balance another consumer can move.
 */
export function providerTotal(rows, { since = null, until = null } = {}) {
  const from = since ? Date.parse(since) : -Infinity;
  const to = until ? Date.parse(until) : Infinity;
  const selected = rows.filter((row) => {
    const t = Date.parse(row.at);
    return Number.isFinite(t) && t >= from && t <= to;
  });
  const withProvider = selected.filter((row) => typeof row.provider_usd === "number" && Number.isFinite(row.provider_usd));
  const usd = Math.round(withProvider.reduce((sum, row) => sum + Number(row.provider_usd), 0) * 1e12) / 1e12;
  return {
    usd,
    rows: selected.length,
    provided: withProvider.length,
    complete: selected.length > 0 && selected.length === withProvider.length,
    since,
    until,
  };
}

/** The gateway's own model catalogue, including the pricing block. The key is never printed. */
export async function fetchModels({ key, url = DEFAULT_MODELS_URL } = {}) {
  if (!key) throw new Error("OPENGATEWAY_KEY is unset — run under bin/with-secret OPENGATEWAY_KEY");
  const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GET ${url} -> HTTP ${response.status}: ${body?.error?.message ?? "no error message"}`);
  if (!Array.isArray(body.data)) throw new Error(`GET ${url} returned no data array`);
  return body.data;
}

/** The model's live window, or an explicit UNKNOWN window that says why. */
export function pricingFor(models, modelId, { at = new Date().toISOString(), sourceUrl = DEFAULT_MODELS_URL } = {}) {
  const model = models.find((entry) => entry.id === modelId) ?? null;
  if (!model) {
    return { model: null, status: null, window: unknownWindow(`model ${modelId} is not in the gateway's pricing catalogue`, { at, sourceUrl }) };
  }
  return { model, status: model.status ?? null, window: windowFromPricing(model.pricing, { at, sourceUrl }) };
}

/** The gateway's own credit balance. This is the provider-owned number the reconciliation uses. */
export async function fetchCredits({ key, url = DEFAULT_CREDITS_URL } = {}) {
  if (!key) throw new Error("OPENGATEWAY_KEY is unset — run under bin/with-secret OPENGATEWAY_KEY");
  const response = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GET ${url} -> HTTP ${response.status}: ${body?.error?.message ?? "no error message"}`);
  const balance = asNumber(body.balance);
  if (balance === null) throw new Error(`GET ${url} returned no numeric balance`);
  return { balance_usd: balance, currency: body.currency ?? null, at: new Date().toISOString(), source: url };
}
