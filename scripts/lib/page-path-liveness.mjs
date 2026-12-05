/**
 * The path-liveness rule behind the price index (#791).
 *
 * A page-derived price is only worth publishing if the path it belongs to still answers. R133 found
 * 7 of 80 page-listed paths returning 404 — and, more important, that **the 404s are two different
 * faults**: a live host with a stale path (the page outlived its route) and a host that answers
 * nothing at all (the directory lists a seller that no longer exists). A single "invalid" bucket
 * loses the difference and therefore loses the fix.
 *
 * The three states are deliberate:
 *
 *   live        the path answered (any HTTP response other than 404 — 402 is the expected one);
 *   stale-path  the host answers, but the listed path 404s — the page is older than the route;
 *   dead-host   the host itself does not answer (DNS/connect failure), or its root 404s too — a
 *               directory listing something that is gone.
 *
 * A `stale-path` still has a live host: a publisher can fix it by updating the page. A `dead-host`
 * cannot be fixed by the page, and must be treated as an availability finding, not a metadata edit.
 *
 * This module is pure and offline. The network probe lives in `scripts/probe-page-path-liveness.mjs`;
 * the committed sample and its classification live in `apps/console/src/lib/page-path-liveness.generated.json`.
 */

/** The exact three states. No fourth "invalid" bucket — an unrecognised probe is an error, not a state. */
export const PAGE_PRICE_STATES = ["live", "stale-path", "dead-host"];

export const PAGE_PRICE_STATE_LABELS = {
  /** #777: the published label is the measurement, not the internal state id. */
  live: "answered",
  "stale-path": "stale path",
  "dead-host": "dead host",
};

const integerStatus = (value) => (Number.isInteger(value) ? value : null);

/**
 * #788/R131: a probe whose body was empty, unparseable or never delivered is not evidence of a live
 * price, whatever status preceded it. The outcome is recorded beside the status by the fetch wrapper;
 * a stored probe without an outcome predates the field and keeps the status-only rule.
 */
const PROBE_FAILURE_OUTCOMES = new Set(["timeout", "fetch_failure"]);

export function probeFailed(probe) {
  return PROBE_FAILURE_OUTCOMES.has(probe?.pathOutcome);
}

/**
 * Classify one page-derived price from its two probes.
 *
 * `probe.pathStatus` is the listed path's HTTP status (null when nothing answered).
 * `probe.rootStatus` is the host root's HTTP status, used only to split a 404 into stale vs dead.
 *
 * A path 404 plus a root 404 is `dead-host`: the host answers HTTP, but no route it lists (and not
 * even its root) exists. That is the R133 "dead seller" class, not a stale page.
 */
export function classifyProbe(probe) {
  if (!probe || typeof probe !== "object") {
    throw new Error("page-path-liveness: a page-derived price has no probe");
  }
  const pathStatus = integerStatus(probe.pathStatus);
  const rootStatus = integerStatus(probe.rootStatus);

  if (pathStatus === 404) {
    if (rootStatus !== null && rootStatus !== 404) return "stale-path";
    return "dead-host";
  }
  /**
   * #788/R131: a 200 with 0 bytes, an unparseable body, a timeout or a 5xx after retries is a failed
   * probe, not a live path. Reporting it `live` is the R131 defect with the opposite sign.
   */
  if (probeFailed(probe)) return "dead-host";
  if (pathStatus !== null) return "live";
  /** No HTTP status: DNS failure, connect refusal or timeout. Nothing answered. */
  return "dead-host";
}

export function stateLabel(state) {
  const label = PAGE_PRICE_STATE_LABELS[state];
  if (!label) throw new Error(`page-path-liveness: unknown state "${state}"`);
  return label;
}

/** A row is only a usable price when its path is live and the probe is dated and readable. */
export function isLivePrice(row) {
  return (
    row &&
    row.state === "live" &&
    row.probe &&
    Number.isInteger(row.probe.pathStatus) &&
    row.probe.pathStatus !== 404 &&
    !probeFailed(row.probe) &&
    typeof row.probe.readOn === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.probe.readOn)
  );
}

/**
 * Derive the pricing output and the withheld lists from the committed sample.
 *
 * `prices` contains **live rows only**; every stale-path or dead-host row is in `withheld` with its
 * cause. This is the whole rule the row asks for: a price is emitted only when the path answered.
 */
export function derivePagePriceIndex(source) {
  if (!source || !Array.isArray(source.rows)) {
    throw new Error("page-path-liveness: the sample has no rows");
  }
  const rows = source.rows.map((row) => {
    const state = classifyProbe(row.probe);
    return {
      ...row,
      state,
      stateLabel: stateLabel(state),
    };
  });

  const prices = rows.filter((row) => row.state === "live").map(toPriceRow);
  const stalePath = rows.filter((row) => row.state === "stale-path").map(toWithheldRow);
  const deadHost = rows.filter((row) => row.state === "dead-host").map(toWithheldRow);

  const counts = {
    sampled: rows.length,
    live: prices.length,
    stalePath: stalePath.length,
    deadHost: deadHost.length,
  };
  if (counts.live + counts.stalePath + counts.deadHost !== counts.sampled) {
    throw new Error("page-path-liveness: the three states do not add up to the sample");
  }

  return {
    schema: "paystage-page-path-liveness/v1",
    source: source.source ?? null,
    sampledOn: source.sampledOn ?? null,
    population: counts,
    prices,
    withheld: { stalePath, deadHost },
    operators: operatorFindings(rows),
    rows,
  };
}

function toPriceRow(row) {
  return {
    host: row.host,
    url: row.url,
    method: row.method,
    priceUsd: row.pagePriceUsd,
    priceText: row.pagePriceText,
    state: row.state,
    stateLabel: row.stateLabel,
    probe: row.probe,
  };
}

function toWithheldRow(row) {
  return {
    host: row.host,
    url: row.url,
    method: row.method,
    priceUsd: row.pagePriceUsd,
    priceText: row.pagePriceText,
    state: row.state,
    stateLabel: row.stateLabel,
    reason:
      row.state === "stale-path"
        ? "host answers, listed path returns 404"
        : row.probe?.pathOutcome === "timeout"
          ? `nothing answered before the deadline after ${row.probe.pathAttempts ?? "?"} attempt(s)`
          : row.probe?.pathOutcome === "fetch_failure"
            ? `HTTP ${row.probe.pathStatus ?? "no status"} with ${row.probe.pathBytes ?? 0} bytes produced no readable body`
            : Number.isInteger(row.probe?.pathStatus)
              ? "listed path and host root both return 404"
              : "nothing answered (DNS, connect failure or timeout)",
    probe: row.probe,
  };
}

/**
 * One publisher with more than one stale path is a publisher defect, not market noise. Also carry the
 * separate page/challenge disagreement R130 measured, so the operator is named rather than averaged.
 */
function operatorFindings(rows) {
  const byPublisher = new Map();
  for (const row of rows) {
    if (row.state !== "stale-path") continue;
    const publisher = publisherOf(row.host);
    if (!byPublisher.has(publisher)) byPublisher.set(publisher, []);
    byPublisher.get(publisher).push(row.host);
  }
  const findings = [];
  for (const [publisher, hosts] of byPublisher) {
    if (hosts.length < 2) continue;
    findings.push({
      publisher,
      stalePathHosts: hosts.sort(),
      stalePathCount: hosts.length,
      /** R130: four kopachelli pages said $0.001 against a $0.005 challenge. Named, never averaged. */
      pageChallengeDisagreement:
        publisher === "kopachelli.workers.dev"
          ? {
              pageUsd: 0.001,
              challengeUsd: 0.005,
              hosts: 4,
              source: "R130",
              note: "four pages understate the challenge five-fold; the challenge is the authority, the page is marked wrong",
            }
          : null,
    });
  }
  return findings.sort((a, b) => b.stalePathCount - a.stalePathCount || a.publisher.localeCompare(b.publisher));
}

/** `a.b.kopachelli.workers.dev` → `kopachelli.workers.dev`; enough to name a publisher, not a tenant. */
export function publisherOf(host) {
  const parts = String(host).split(".");
  return parts.length >= 3 ? parts.slice(-3).join(".") : String(host);
}

/**
 * The guard's pure half: report every page-derived price that is emitted without a live probe.
 * Kept exported so a fixture can prove the refusal without touching the network.
 */
export function unprobedPagePrices(candidate) {
  const problems = [];
  const prices = Array.isArray(candidate?.prices) ? candidate.prices : [];
  for (const price of prices) {
    if (price.pageDerived === false) continue;
    const state = price.state ?? (price.probe ? classifyProbe(price.probe) : null);
    if (state !== "live") {
      problems.push(
        `${price.host ?? "unknown host"} emits ${price.priceText ?? price.priceUsd ?? "a price"} as page-derived without a live path probe (state ${state ?? "none"})`,
      );
    } else if (
      !price.probe ||
      !Number.isInteger(price.probe.pathStatus) ||
      price.probe.pathStatus === 404 ||
      probeFailed(price.probe)
    ) {
      problems.push(`${price.host ?? "unknown host"} is live but carries no readable path probe`);
    }
  }
  return problems;
}

/** Compare the committed classification with a fresh derivation, field by field. */
export function auditPagePriceIndex(source, committed) {
  const expected = derivePagePriceIndex(source);
  const problems = [];

  for (const key of ["sampled", "live", "stalePath", "deadHost"]) {
    if (committed?.population?.[key] !== expected.population[key]) {
      problems.push(`population.${key} is ${committed?.population?.[key]}, the sample derives ${expected.population[key]}`);
    }
  }
  if (!Array.isArray(committed?.prices)) problems.push("the committed index has no prices array");
  if (committed?.prices?.length !== expected.prices.length) {
    problems.push(`prices has ${committed?.prices?.length} rows, the sample yields ${expected.prices.length} live rows`);
  }
  const withheld = committed?.withheld ?? {};
  if ((withheld.stalePath ?? []).length !== expected.withheld.stalePath.length) {
    problems.push(`withheld.stalePath has ${(withheld.stalePath ?? []).length} rows, the sample yields ${expected.withheld.stalePath.length}`);
  }
  if ((withheld.deadHost ?? []).length !== expected.withheld.deadHost.length) {
    problems.push(`withheld.deadHost has ${(withheld.deadHost ?? []).length} rows, the sample yields ${expected.withheld.deadHost.length}`);
  }
  problems.push(...unprobedPagePrices(committed));
  if ((committed?.operators ?? []).length === 0) {
    problems.push("no publisher is named — a stale-path cluster must be attributed, not averaged");
  }
  return { expected, problems };
}
