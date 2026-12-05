/**
 * `mint` — turn one existing catalogue file into x402 route definitions, *without* inventing anything.
 *
 * The row this implements (#661) is deliberately narrower than the whole Shopify-for-agents plan: it
 * reads a CSV/JSON catalogue, parses prices into atomic USDC, and emits (a) the x402 route
 * definitions and (b) a first-class refusal list. It does not price a seller's item, stand up a
 * storefront, or publish a listing — the seller reviews one diff and an operator runs the deploy.
 *
 * Three rules are encoded here, and the tests pin each of them:
 *
 *   1. **No price is ever defaulted.** A missing, unparseable, zero, negative or over-precise price
 *      becomes a refusal with its reason; the item never reaches `routes.json`.
 *   2. **A name identifies one route.** Two items with the same name (case/space folded) — or two
 *      different names that slug to the same path — cannot both be listed; the later one is refused.
 *   3. **The diff names every rejection.** The review screen is the product: a seller sees exactly
 *      what will be listed, what was refused, and why, in one screen.
 *
 * Amounts are decimal strings converted with integer arithmetic only (no float multiplication):
 * `0.05` -> `"50000"`. Any value that cannot be represented exactly in USDC's six decimals is
 * refused rather than rounded.
 */

/** USDC on Base, the settlement asset the rest of the repo uses. */
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const NETWORK = "eip155:8453";
export const USDC_DECIMALS = 6;
export const MAX_TIMEOUT_SECONDS = 300;
export const FORMAT = "paystage.mint/1";
export const ROUTES_FORMAT = "paystage.mint.routes/1";
export const REFUSALS_FORMAT = "paystage.mint.refusals/1";

/** A price can carry an optional `$`/`USD`/`USDC` wrapper; the number itself must be plain decimal. */
const PRICE_RE = /^\s*\$?\s*(\d{1,12})(?:\.(\d+))?\s*(?:usdc|usd)?\s*$/i;
const PAY_TO_RE = /^0x[0-9a-fA-F]{40}$/;

/** Sum `whole` + `fraction` into atomic units without ever touching a float. */
function toAtomic(whole, fraction) {
  const padded = `${fraction ?? ""}000000`.slice(0, USDC_DECIMALS);
  return BigInt(whole) * 10n ** BigInt(USDC_DECIMALS) + BigInt(padded);
}

/** `50000n` -> `"0.05"`; the inverse of `toAtomic`, used for display only. */
export function atomicToUsdc(atomic) {
  const text = BigInt(atomic).toString().padStart(USDC_DECIMALS + 1, "0");
  const whole = text.slice(0, -USDC_DECIMALS);
  const fraction = text.slice(-USDC_DECIMALS).replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

/**
 * Parse one catalogue price into atomic USDC.
 *
 * Returns `{ ok: true, atomic, usdc }` or `{ ok: false, reason }`. The `reason` is written for the
 * seller, not for a developer: it says what was read and why it cannot be listed.
 */
export function parsePrice(value) {
  if (value === null || value === undefined) {
    return { ok: false, reason: "missing price" };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { ok: false, reason: "price is not a finite number" };
  } else if (typeof value !== "string") {
    return { ok: false, reason: `price is ${typeof value}, not a number or decimal string` };
  }
  const raw = typeof value === "number" ? String(value) : value;
  if (raw.trim() === "") return { ok: false, reason: "missing price" };
  if (/^\s*-/.test(raw)) return { ok: false, reason: `negative price ${JSON.stringify(raw.trim())}` };

  const match = PRICE_RE.exec(raw);
  if (match === null) {
    return {
      ok: false,
      reason: `unparseable price ${JSON.stringify(raw.trim())} — use a plain decimal such as 0.05 or 5`,
    };
  }
  const [, whole, fraction = ""] = match;
  if (fraction.length > USDC_DECIMALS) {
    return {
      ok: false,
      reason: `price has ${fraction.length} decimal places; USDC has ${USDC_DECIMALS} — it cannot be represented exactly, and mint does not round`,
    };
  }
  const atomic = toAtomic(whole, fraction);
  if (atomic === 0n) {
    return { ok: false, reason: "price is zero — a listed resource must cost more than 0" };
  }
  return { ok: true, atomic: atomic.toString(), usdc: atomicToUsdc(atomic) };
}

/** URL-safe route slug. Non-Latin names get a stable positional fallback rather than an empty path. */
export function slugify(name, index = 0) {
  const slug = String(name)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? `item-${index + 1}` : slug;
}

/** Fold case and whitespace so "Market Snapshot" and "  market   snapshot " are the same name. */
function nameKey(name) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function textField(value) {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Turn catalogue rows into routes and refusals. Pure: no filesystem, no clock, no network.
 *
 * `rows` is `[{ name, description, price, at }]`; `at` is the human locator ("row 4", "item 2").
 */
export function planCatalogue(rows, { payTo = null } = {}) {
  const listed = [];
  const refused = [];
  const names = new Map();
  const paths = new Map();

  for (const [index, row] of rows.entries()) {
    const at = row.at ?? `item ${index + 1}`;
    const name = typeof row.name === "string" ? row.name.trim() : row.name;

    const reasons = [];
    if (!textField(name)) reasons.push(typeof name === "string" || name === undefined ? "missing name" : "name is not text");
    if (!textField(row.description)) {
      reasons.push(
        typeof row.description === "string" || row.description === undefined
          ? "missing description"
          : "description is not text",
      );
    }
    const price = parsePrice(row.price);
    if (!price.ok) reasons.push(price.reason);

    if (reasons.length > 0) {
      refused.push({ name: typeof name === "string" && name !== "" ? name : null, at, reason: reasons.join("; ") });
      continue;
    }

    const key = nameKey(name);
    if (names.has(key)) {
      const first = names.get(key);
      refused.push({
        name,
        at,
        reason: `duplicate name ${JSON.stringify(name)} — already listed from ${first.at}`,
      });
      continue;
    }

    const slug = slugify(name, index);
    const path = `/catalogue/${slug}`;
    if (paths.has(path)) {
      const first = paths.get(path);
      refused.push({
        name,
        at,
        reason: `route path ${path} collides with ${JSON.stringify(first.name)} (${first.at})`,
      });
      continue;
    }

    const item = {
      name,
      description: row.description.trim(),
      slug,
      path,
      priceAtomic: price.atomic,
      priceUsdc: price.usdc,
      at,
    };
    names.set(key, item);
    paths.set(path, item);
    listed.push(item);
  }

  const warnings = [];
  if (payTo === null) {
    warnings.push(
      "no --pay-to supplied: routes carry the price but no payout address; add one before serving (this command does not list or deploy)",
    );
  }

  return { listed, refused, warnings };
}

/** Parse one CSV cell/record stream per RFC 4180 (quoted commas, doubled quotes, CRLF). */
export function parseCsv(text) {
  const records = [];
  let record = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let sawCell = false;

  const pushRecord = () => {
    // A trailing newline produces an empty final record; ignore it.
    if (record.length === 0 && cell === "") return;
    record.push(cell);
    records.push({ cells: record, line: recordLine });
    record = [];
    cell = "";
    sawCell = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      sawCell = true;
    } else if (char === ",") {
      record.push(cell);
      cell = "";
      sawCell = false;
    } else if (char === "\r") {
      // Consumed by the following `\n`.
    } else if (char === "\n") {
      pushRecord();
      line += 1;
      recordLine = line;
    } else {
      cell += char;
      sawCell = true;
    }
  }
  if (quoted) throw new Error("catalogue CSV has an unterminated quoted field");
  if (sawCell || cell !== "" || record.length > 0) pushRecord();
  return records;
}

/** Strip a UTF-8 BOM from the first header cell; spreadsheet exports add it. */
function cleanHeader(value) {
  return value.replace(/^\uFEFF/, "").trim().toLowerCase();
}

/**
 * Read a CSV catalogue. The header must name `name`, `description` and `price`; extra columns are
 * ignored, so an export from a spreadsheet works without editing.
 */
export function rowsFromCsv(text) {
  const records = parseCsv(text);
  if (records.length === 0) throw new Error("catalogue CSV is empty");

  const header = records[0].cells.map(cleanHeader);
  const index = {};
  for (const field of ["name", "description", "price"]) {
    const at = header.indexOf(field);
    if (at === -1) {
      throw new Error(`catalogue CSV is missing the "${field}" column (found: ${header.join(", ")})`);
    }
    index[field] = at;
  }

  return records.slice(1).map(({ cells, line }) => {
    const padded = [...cells, ...Array(Math.max(0, header.length - cells.length)).fill("")];
    return {
      name: padded[index.name],
      description: padded[index.description],
      price: padded[index.price],
      at: `row ${line}`,
    };
  });
}

/**
 * Read a JSON catalogue: either a bare array, or an object whose first array-valued key among
 * `items`, `products`, `catalogue`, `entries` is the list. Anything else is a structural error, not
 * a silently empty catalogue.
 */
export function rowsFromJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`catalogue JSON is not valid JSON: ${error.message}`);
  }

  let items;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed !== null && typeof parsed === "object") {
    const key = ["items", "products", "catalogue", "entries"].find((candidate) => Array.isArray(parsed[candidate]));
    if (key === undefined) throw new Error('catalogue JSON must be an array or an object with an "items" array');
    items = parsed[key];
  } else {
    throw new Error("catalogue JSON must be an array or an object with an \"items\" array");
  }

  return items.map((item, i) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      return { name: undefined, description: undefined, price: undefined, at: `item ${i + 1}` };
    }
    return {
      name: item.name,
      description: item.description,
      price: item.price,
      at: `item ${i + 1}`,
    };
  });
}

/** Choose the parser by extension, then by first non-space character. */
export function rowsFromCatalogue(text, filename = "") {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv")) return rowsFromCsv(text);
  if (lower.endsWith(".json")) return rowsFromJson(text);
  if (text.trimStart().startsWith("[") || text.trimStart().startsWith("{")) return rowsFromJson(text);
  return rowsFromCsv(text);
}

/** The accepted items as x402 v2 route definitions, in catalogue order. */
export function buildRoutes(plan, { payTo = null } = {}) {
  return {
    format: ROUTES_FORMAT,
    x402Version: 2,
    network: NETWORK,
    asset: USDC_BASE,
    decimals: USDC_DECIMALS,
    routes: plan.listed.map((item) => ({
      path: item.path,
      method: "GET",
      name: item.name,
      description: item.description,
      accepts: [
        {
          scheme: "exact",
          network: NETWORK,
          asset: USDC_BASE,
          amount: item.priceAtomic,
          maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
          ...(payTo === null ? {} : { payTo }),
        },
      ],
    })),
  };
}

export function buildRefusals(plan) {
  return { format: REFUSALS_FORMAT, count: plan.refused.length, refusals: plan.refused };
}

export function buildManifest(plan, { source, payTo = null }) {
  return {
    format: FORMAT,
    source,
    network: NETWORK,
    asset: USDC_BASE,
    decimals: USDC_DECIMALS,
    payTo,
    counts: { total: plan.listed.length + plan.refused.length, listed: plan.listed.length, refused: plan.refused.length },
    warnings: plan.warnings,
  };
}

function quoteDescription(description, max = 64) {
  const text = description.replace(/\s+/g, " ").trim();
  return `"${text.length > max ? `${text.slice(0, max - 1)}…` : text}"`;
}

function pad(text, width) {
  return text.length >= width ? text : `${text}${" ".repeat(width - text.length)}`;
}

/**
 * The one review screen. Everything a seller needs to approve or reject the run: the mode, each
 * listed item with its atomic amount, each refusal with its reason, and where the output would go.
 */
export function renderDiff(plan, { source, outDir, dryRun = false, payTo = null } = {}) {
  const lines = [];
  lines.push(`mint — review before anything is listed`);
  lines.push(`source: ${source}`);
  lines.push(`mode:   ${dryRun ? "dry run — nothing will be written" : "write — one directory will be created"}`);
  lines.push(`pay to: ${payTo ?? "(none supplied — routes are price-only)"}`);
  lines.push("");

  lines.push(`WILL LIST (${plan.listed.length})`);
  if (plan.listed.length === 0) {
    lines.push("  (none)");
  } else {
    const pathWidth = Math.max(...plan.listed.map((item) => item.path.length), 4);
    const priceWidth = Math.max(...plan.listed.map((item) => item.priceUsdc.length), 5);
    for (const item of plan.listed) {
      lines.push(
        `  + ${pad(item.path, pathWidth)}  ${pad(`$${item.priceUsdc}`, priceWidth)}  ${pad(`${item.priceAtomic} atomic`, 16)}  ${quoteDescription(item.description)}`,
      );
    }
  }
  lines.push("");

  lines.push(`REFUSED (${plan.refused.length}) — never priced at a default`);
  if (plan.refused.length === 0) {
    lines.push("  (none)");
  } else {
    for (const refusal of plan.refused) {
      const label = refusal.name === null ? "(no name)" : JSON.stringify(refusal.name);
      lines.push(`  - ${label} (${refusal.at}) — ${refusal.reason}`);
    }
  }
  lines.push("");
  lines.push(`TOTAL ${plan.listed.length} listed · ${plan.refused.length} refused`);

  for (const warning of plan.warnings) lines.push(`WARNING ${warning}`);

  if (dryRun) {
    lines.push("DRY RUN — nothing written");
  } else if (plan.listed.length === 0) {
    lines.push("NOTHING TO LIST — nothing written");
  } else {
    lines.push(`WRITE ${outDir}/ (routes.json, refusals.json, manifest.json)`);
  }
  return `${lines.join("\n")}\n`;
}

/** Validate a seller-supplied payout address; a typo here sends money nowhere. */
export function validatePayTo(payTo) {
  if (payTo === null || payTo === undefined) return null;
  if (!PAY_TO_RE.test(payTo)) {
    throw new Error(`--pay-to must be a 0x-prefixed 20-byte address, got ${JSON.stringify(payTo)}`);
  }
  return payTo;
}
