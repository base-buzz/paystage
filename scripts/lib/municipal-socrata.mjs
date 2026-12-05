/**
 * Shared rules for the municipal Socrata unclaimed-property scan (#723).
 *
 * The one rule this file exists to enforce: **a Socrata catalog is federated**, so a result
 * can belong to another jurisdiction. A hit is the portal's own only when its metadata domain
 * is the portal domain (or a declared alias); everything else is `foreign` and is counted in
 * its own bucket, never in the portal's hits-with-amounts.
 *
 * Offline by design: the fetcher is `scripts/scan-municipal-socrata.mjs`; every function here
 * takes already-fetched catalog results, so the guard and tests never touch the network.
 */

/** Case- and www-insensitive domain key. */
export function normalizeDomain(domain) {
  return String(domain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

/** Domains that answer for one jurisdiction (Austin runs two Socrata hosts). */
export function ownDomains(portal) {
  return new Set([portal.domain, ...(portal.aliases ?? [])].map(normalizeDomain));
}

/**
 * Is this catalog result the portal's own, or another jurisdiction's?
 *
 * A federated search returns other cities' datasets when `search_context` is missing; this is
 * the classification that stops such a hit being counted as the portal's. `metadata.domain` is
 * the only field consulted — the portal's own `attribution` text is not proof of ownership.
 */
export function classifyHit(portal, result) {
  const domain = normalizeDomain(result?.metadata?.domain);
  if (!domain) return { classification: "foreign", reason: "result carries no metadata.domain" };
  return ownDomains(portal).has(domain)
    ? { classification: "own", reason: null }
    : { classification: "foreign", reason: `metadata.domain ${domain} is outside ${portal.domain}` };
}

const AMOUNT_FIELD =
  /(amount|amt|value|balance|cash|refund|check_?amount|dollar|total|sum|price|credit|owed|claim_?amount|payment)/i;
const OWNER_FIELD = /(owner|name|payee|claimant|holder|heir|estate|business|last|first|entity|person|recipient)/i;

/** A column that carries a dollar quantity. */
export function isAmountColumn(column) {
  return AMOUNT_FIELD.test(`${column.field ?? ""} ${column.name ?? ""}`);
}

/** A column that identifies a person or business that could claim the property. */
export function isOwnerColumn(column) {
  if (isAmountColumn(column)) return false;
  return OWNER_FIELD.test(`${column.field ?? ""} ${column.name ?? ""}`);
}

/** Flatten Socrata's parallel column arrays into named columns. */
export function columnsOf(result) {
  const fields = result?.resource?.columns_field_name ?? [];
  const names = result?.resource?.columns_name ?? [];
  const types = result?.resource?.columns_datatype ?? [];
  const length = Math.max(fields.length, names.length, types.length);
  const columns = [];
  for (let index = 0; index < length; index += 1) {
    columns.push({
      field: fields[index] ?? `column_${index}`,
      name: names[index] ?? "",
      datatype: types[index] ?? "",
    });
  }
  return columns;
}

/** Socrata type/lens pair: a row-addressable dataset, never a file/story/chart. */
export function isTabular(result) {
  return result?.resource?.type === "dataset" && result?.resource?.lens_view_type === "tabular";
}

/**
 * Decide whether a hit can answer "is this name on the list, and how much".
 *
 * The row's rule is absolute: **a dataset without amounts is not usable for this purpose**.
 * A name-only list still counts as a hit, but in the without-amounts bucket with its reason.
 */
export function assessHit(portal, result) {
  const ownership = classifyHit(portal, result);
  const columns = columnsOf(result);
  const amountColumns = columns.filter(isAmountColumn).map((column) => column.field);
  const ownerColumns = columns.filter(isOwnerColumn).map((column) => column.field);
  const tabular = isTabular(result);
  let reason = null;
  if (ownership.classification !== "own") reason = ownership.reason;
  else if (!tabular) reason = `non-tabular (${result?.resource?.type ?? "unknown"} / ${result?.resource?.lens_view_type ?? "no lens"})`;
  else if (amountColumns.length === 0) reason = "no amount column";
  else if (ownerColumns.length === 0) reason = "no owner identifier column";
  return {
    ...ownership,
    resourceId: result?.resource?.id ?? null,
    name: result?.resource?.name ?? null,
    type: result?.resource?.type ?? null,
    lensViewType: result?.resource?.lens_view_type ?? null,
    domain: normalizeDomain(result?.metadata?.domain),
    url: result?.permalink ?? null,
    tabular,
    columns,
    amountColumns,
    ownerColumns,
    usable: ownership.classification === "own" && tabular && amountColumns.length > 0 && ownerColumns.length > 0,
    reason,
  };
}

/** Normalise a scanner hit record to the fields the guard requires. */
export function hitRecord(portal, result, { query, scannedAt } = {}) {
  const assessment = assessHit(portal, result);
  return { ...assessment, query: query ?? null, scannedAt: scannedAt ?? null };
}

/** Per-portal counts; `withAmounts` and `usable` only ever count the portal's own hits. */
export function countPortal(portal) {
  const hits = portal.hits ?? [];
  const own = hits.filter((hit) => hit.classification === "own");
  return {
    hits: hits.length,
    own: own.length,
    foreign: hits.filter((hit) => hit.classification === "foreign").length,
    withAmounts: own.filter((hit) => hit.amountColumns?.length > 0).length,
    withoutAmounts: own.filter((hit) => !(hit.amountColumns?.length > 0)).length,
    usable: own.filter((hit) => hit.usable).length,
  };
}

/** Whole-artefact counts, recomputed from the rows rather than trusted from a summary. */
export function summarize(portals) {
  const total = {
    portals: portals.length,
    reachable: portals.filter((portal) => portal.status === "ok").length,
    failed: portals.filter((portal) => portal.status !== "ok").length,
    hits: 0,
    own: 0,
    foreign: 0,
    withAmounts: 0,
    withoutAmounts: 0,
    usable: 0,
  };
  const candidates = [];
  for (const portal of portals) {
    const counts = countPortal(portal);
    total.hits += counts.hits;
    total.own += counts.own;
    total.foreign += counts.foreign;
    total.withAmounts += counts.withAmounts;
    total.withoutAmounts += counts.withoutAmounts;
    total.usable += counts.usable;
    for (const hit of portal.hits ?? []) {
      if (hit.classification === "own" && hit.usable) {
        candidates.push({
          portal: portal.id,
          jurisdiction: portal.jurisdiction,
          population: portal.population ?? null,
          resourceId: hit.resourceId,
          name: hit.name,
          url: hit.url,
          amountColumns: hit.amountColumns,
          ownerColumns: hit.ownerColumns,
          rowCount: hit.rowCount ?? null,
          hitRate: hit.hitRate ?? null,
        });
      }
    }
  }
  /* "Best" means the closest to the row's subject first — an explicit unclaimed-property
     dataset outranks an uncashed-checks list — then the largest owner-level measurement. */
  const subjectRank = (candidate) => (/unclaimed property/i.test(candidate.name ?? "") ? 2 : /unclaimed/i.test(candidate.name ?? "") ? 1 : 0);
  candidates.sort((a, b) => subjectRank(b) - subjectRank(a) || (b.rowCount ?? -1) - (a.rowCount ?? -1));
  return { ...total, candidates, bestCandidate: candidates[0] ?? null };
}

/** Reasons a committed artefact is not evidence. */
export function validateScan(scan) {
  const problems = [];
  if (!scan || typeof scan !== "object") return ["artefact is not an object"];
  if (scan.schemaVersion !== 1) problems.push("schemaVersion must be 1");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scan.scannedAt ?? "")) problems.push("scannedAt must be a date");
  if (!Array.isArray(scan.queries) || scan.queries.length === 0) problems.push("queries must name at least one query string");
  if (!Array.isArray(scan.portals) || scan.portals.length === 0) return [...problems, "portals must be a non-empty array"];

  const seenPortals = new Set();
  for (const portal of scan.portals) {
    const label = portal?.id ?? "(no id)";
    if (!portal?.id) problems.push("portal without an id");
    else if (seenPortals.has(portal.id)) problems.push(`${label}: duplicate portal id`);
    else seenPortals.add(portal.id);
    if (!portal?.domain) problems.push(`${label}: no domain`);
    if (!portal?.jurisdiction) problems.push(`${label}: no jurisdiction`);
    if (!Array.isArray(portal?.queries) || portal.queries.length === 0) problems.push(`${label}: no query record`);
    for (const record of portal?.queries ?? []) {
      if (!record.query) problems.push(`${label}: query record without a query string`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date ?? "")) problems.push(`${label}: query record without a date`);
    }
    const counts = countPortal(portal);
    if (portal?.counts && JSON.stringify(portal.counts) !== JSON.stringify(counts)) {
      problems.push(`${label}: stored counts do not re-derive from the hits`);
    }
    for (const hit of portal?.hits ?? []) {
      const hitLabel = `${label}/${hit.resourceId ?? "?"}`;
      if (hit.classification !== "own" && hit.classification !== "foreign") problems.push(`${hitLabel}: classification must be own or foreign`);
      if (hit.classification === "foreign") {
        /* A foreign hit is labelled with the jurisdiction that owns it and is never usable here. */
        if (!hit.domain) problems.push(`${hitLabel}: foreign hit without its owning domain`);
        if (hit.usable) problems.push(`${hitLabel}: a foreign hit may not be usable for this portal`);
      }
      if (hit.classification === "own") {
        if (!ownDomains(portal).has(normalizeDomain(hit.domain))) {
          problems.push(`${hitLabel}: own hit's domain ${hit.domain ?? "(none)"} is not the portal's`);
        }
        if (!Array.isArray(hit.amountColumns)) problems.push(`${hitLabel}: amountColumns must be an array`);
        if (hit.usable && (hit.amountColumns?.length ?? 0) === 0) problems.push(`${hitLabel}: usable without an amount column`);
        if (hit.usable && (hit.ownerColumns?.length ?? 0) === 0) problems.push(`${hitLabel}: usable without an owner identifier`);
        if (!hit.usable && !hit.reason) problems.push(`${hitLabel}: unusable hit must say why`);
      }
    }
  }

  const derived = summarize(scan.portals);
  if (scan.summary) {
    for (const key of ["portals", "reachable", "hits", "own", "foreign", "withAmounts", "withoutAmounts", "usable"]) {
      if (scan.summary[key] !== derived[key]) problems.push(`summary.${key} is ${scan.summary[key]}, re-derives to ${derived[key]}`);
    }
  }
  return problems;
}
