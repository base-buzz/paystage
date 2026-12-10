/**
 * #942 — the payee view over the committed supply capture.
 *
 * This is a **catalogue** measurement, not a settled-volume one. Each row of
 * `/work/ops/docs/state/supply/<date>.json` is one advertised `accept`: a `payee`, a `resource`, a
 * `network`, a payment `asset` and an `amount`. The capture is committed in this repo (gzipped) so the
 * page can be re-derived offline.
 *
 * The trap this module exists to avoid: `amount` is **not** a decimal USDC figure. It is the integer
 * atomic amount of the row's `asset`, written as a string, and the capture carries no `decimals`
 * field. The assets do not share a scale — USDC is 6 decimals (`USDC_DECIMALS` in
 * `scripts/lib/mint.mjs`) while other assets in the same file carry 18- and 30-decimal units — so
 * there is no single divisor and no honest dollar total. A naive `Number(amount) / 1e6` (the
 * existing census path at `scripts/lib/census.mjs`) turns the largest rows into ~1.5e23 and the file
 * sum into ~4.88e29, which is the nonsense the row warned about.
 *
 * The published measure is therefore **share of accepts (rows)**, with the distinct-payee population
 * and the capture date. The volume-weighted view is explicitly marked not measurable, never guessed.
 */

/** Schema of the published artefact. */
export const PAYEE_VIEW_SCHEMA = "paystage-payee-view/v1";

/** The cuts the row asks for: top N payees' share of the capture's accepts. */
export const PAYEE_VIEW_CUTS = [10, 50, 100, 308];

/** The capture's own header, checked against the rows so a partial or mislabelled file cannot ship. */
export function assertPayeeViewCapture(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.items)) {
    throw new Error("payee-view: the supply capture has no items[] array");
  }
  if (snapshot.items.length === 0) throw new Error("payee-view: the supply capture has no accept rows");
  if (typeof snapshot.measured_at !== "string" || snapshot.measured_at === "") {
    throw new Error("payee-view: the supply capture has no measured_at date");
  }
  return snapshot;
}

const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

/** The integer amount of a row, or null; the capture stores it as a decimal string. */
const atomicOf = (value) => (typeof value === "string" && /^\d+$/.test(value.trim()) ? value.trim() : null);

const hostOf = (resource) => {
  try {
    return resource ? new URL(resource).host : null;
  } catch {
    return null;
  }
};

/**
 * One pass over the capture's accept rows, grouped by payee.
 *
 * Returns the exact artefact the generator writes. A payee is the lower-cased address, matching the
 * capture's own `payees` header; the raw-string count is kept beside it so checksum casing is stated
 * rather than silently normalised away.
 */
export function derivePayeeView(snapshot, { captureFile = null, sha256 = null } = {}) {
  assertPayeeViewCapture(snapshot);

  const perPayee = new Map();
  const rawPayees = new Set();
  const assets = new Set();
  let amountRows = 0;
  let nullAmounts = 0;
  let withoutPayee = 0;
  let withoutHost = 0;
  const baseUsdcAmounts = [];
  let largestAtomic = null;

  for (const row of snapshot.items) {
    const rawPayee = String(row?.payee ?? "").trim();
    if (rawPayee === "") {
      withoutPayee += 1;
      continue;
    }
    rawPayees.add(rawPayee);
    const payee = rawPayee.toLowerCase();
    const resource = String(row?.resource ?? "");
    const host = hostOf(resource);
    if (host === null) withoutHost += 1;

    const amount = atomicOf(row?.amount);
    if (amount === null) nullAmounts += 1;
    else {
      amountRows += 1;
      if (String(row?.asset ?? "").toLowerCase() === BASE_USDC) baseUsdcAmounts.push(amount);
      if (largestAtomic === null || amount.length > largestAtomic.amount.length ||
        (amount.length === largestAtomic.amount.length && amount > largestAtomic.amount)) {
        largestAtomic = { asset: String(row?.asset ?? ""), network: String(row?.network ?? ""), amount };
      }
    }
    if (String(row?.asset ?? "") !== "") assets.add(String(row.asset));

    const entry = perPayee.get(payee) ?? { accepts: 0, hosts: new Set(), resources: new Set() };
    entry.accepts += 1;
    if (host !== null) entry.hosts.add(host);
    if (resource !== "") entry.resources.add(resource);
    perPayee.set(payee, entry);
  }

  if (perPayee.size === 0) throw new Error("payee-view: no payee could be read from the capture");
  const totalAccepts = snapshot.items.length;
  const payeeRows = [...perPayee.entries()]
    .map(([address, entry]) => ({
      address,
      accepts: entry.accepts,
      hosts: entry.hosts.size,
      resources: entry.resources.size,
    }))
    .sort((a, b) => b.accepts - a.accepts || a.address.localeCompare(b.address));

  const round4 = (value) => Math.round(value * 10000) / 10000;
  const cut = (n) => {
    const selected = payeeRows.slice(0, n);
    const accepts = selected.reduce((sum, row) => sum + row.accepts, 0);
    return {
      payees: selected.length,
      requested: n,
      accepts,
      share: round4(accepts / totalAccepts),
    };
  };

  const multiHostPayees = payeeRows.filter((row) => row.hosts >= 2);
  const multiHostAccepts = multiHostPayees.reduce((sum, row) => sum + row.accepts, 0);

  const sortedBaseUsdc = baseUsdcAmounts.map(Number).sort((a, b) => a - b);
  const middle = sortedBaseUsdc.length / 2;
  const baseUsdcMedianAtomic = sortedBaseUsdc.length === 0
    ? null
    : sortedBaseUsdc.length % 2 === 1
      ? sortedBaseUsdc[(sortedBaseUsdc.length - 1) / 2]
      : (sortedBaseUsdc[middle - 1] + sortedBaseUsdc[middle]) / 2;

  const top = payeeRows.slice(0, 10).map((row, index) => ({
    rank: index + 1,
    address: row.address,
    accepts: row.accepts,
    hosts: row.hosts,
    share: round4(row.accepts / totalAccepts),
  }));

  const headerPayees = Number(snapshot.payees);
  if (Number.isFinite(headerPayees) && headerPayees !== payeeRows.length) {
    throw new Error(
      `payee-view: the capture header says ${headerPayees} payees but the rows hold ${payeeRows.length} lower-cased addresses`,
    );
  }
  if (Number.isFinite(Number(snapshot.rows)) && Number(snapshot.rows) !== totalAccepts) {
    throw new Error(
      `payee-view: the capture header says ${snapshot.rows} rows but items[] holds ${totalAccepts}`,
    );
  }

  const top308 = cut(308);
  const derivedHeadline = {
    distinctPayees: payeeRows.length,
    multiHostPayees: multiHostPayees.length,
    multiHostShare: round4(multiHostAccepts / totalAccepts),
    top308Payees: top308.payees,
    top308Share: top308.share,
  };

  return {
    schema: PAYEE_VIEW_SCHEMA,
    capture: {
      file: captureFile,
      sha256,
      measuredAt: snapshot.measured_at,
      date: snapshot.measured_at.slice(0, 10),
      source: typeof snapshot.source === "string" ? snapshot.source : null,
      rows: totalAccepts,
      payees: payeeRows.length,
      rawPayeeStrings: rawPayees.size,
      caseOnlyDuplicates: rawPayees.size - payeeRows.length,
      rowsWithoutPayee: withoutPayee,
      rowsWithoutHost: withoutHost,
    },
    unit: {
      field: "amount",
      unit: "the row's asset's atomic units, written as a decimal string",
      decimalsInCapture: false,
      distinctAssets: assets.size,
      amountRows,
      nullAmounts,
      examples: {
        baseUsdcAsset: BASE_USDC,
        baseUsdcMedianAtomic,
        baseUsdcDecimals: 6,
        largestAtomic,
      },
      measure: "share of accepts (rows)",
      volumeMeasured: false,
      reason:
        "The capture carries no decimals field and its assets do not share a scale: USDC is six decimals " +
        "(USDC_DECIMALS in scripts/lib/mint.mjs), while the file's largest amount is written in a unit roughly " +
        "1e29 times the median Base-USDC atomic amount. There is no single divisor, so no dollar total is derived. " +
        "The existing census path divides every row by 1e6 (scripts/lib/census.mjs), which is the path that " +
        "produced the 4.88e29 naive sum.",
    },
    concentration: {
      population: payeeRows.length,
      totalAccepts,
      cuts: PAYEE_VIEW_CUTS.map(cut),
      top,
    },
    multiHost: {
      minHosts: 2,
      payees: multiHostPayees.length,
      accepts: multiHostAccepts,
      share: round4(multiHostAccepts / totalAccepts),
    },
    headline: {
      claimed: {
        operators: 308,
        share: 0.83,
        unit: "volume",
        text: "308 operators, 83% of volume",
      },
      derived: derivedHeadline,
      verdict: "corrected",
      note:
        "The claim is about paying hosts and paid volume (R167's host sweep joined to the observatory). This " +
        `capture is advertised accepts: it cannot reproduce either number. The largest 308 payees here hold ` +
        `${(top308.share * 100).toFixed(2)}% of accepts, and ${multiHostPayees.length} payees advertise two or ` +
        "more hosts — so the row's 308/83% is corrected, not confirmed.",
    },
  };
}

/** The one-line summary the generator prints. */
export function summarisePayeeView(record) {
  const cut308 = record.concentration.cuts.find((row) => row.requested === 308);
  return [
    `${record.concentration.population.toLocaleString("en-US")} payees`,
    `${record.concentration.totalAccepts.toLocaleString("en-US")} accepts`,
    `top 308 ${(Number(cut308?.share ?? 0) * 100).toFixed(2)}%`,
    `multi-host ${record.multiHost.payees.toLocaleString("en-US")}`,
    `capture ${record.capture.date}`,
  ].join(", ");
}
