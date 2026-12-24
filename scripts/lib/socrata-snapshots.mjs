/**
 * #687 — the Socrata snapshot series: pure functions, no network.
 *
 * The fetcher is `bin/socrata-snapshot.mjs`. Everything that decides what a snapshot *is* lives here
 * so the diff, the hash, the manifest guard and the page projection agree on one implementation.
 *
 * Design choices that are load-bearing:
 * - **A content hash is over the canonical serialisation of the rows**, not over the file's bytes.
 *   Re-serialising the same rows (different key order, pretty vs compact) must not look like
 *   tampering; changing a value must. `canonicalize()` is that definition.
 * - **A diff needs two captures.** A dataset with one snapshot gets `diff.status = "baseline"` and
 *   zero counts. `validateManifest()` fails if a baseline carries a diff, so the empty week cannot
 *   be dressed up as a completed one.
 * - **Resolution is at a date, not "the latest".** `resolveRecord()` returns the newest capture on
 *   or before the date asked for, with its hash — the point of the series.
 */

import { createHash } from "node:crypto";

import { admitDataset, loadAllowlist } from "./licence-allowlist.mjs";

export const SCHEMA_VERSION = 1;
export const SNAPSHOT_ROW_CAP = 250;
export const MANIFEST_PATH = "docs/state/socrata-snapshots.json";
export const SNAPSHOT_DIR = "docs/state/socrata";
export const PROJECTION_PATH = "apps/console/src/lib/socrata-history.generated.json";

/**
 * The named set. Eight Socrata hosts, one dataset each, keyed on a field the capture confirms is
 * unique (`count(*) = count(distinct key)`). `licence` is filled from the portal's own `/api/views`
 * metadata at capture; a null licence is recorded as "not published", never inferred.
 */
export const DATASETS = [
  {
    slug: "ramsey-unclaimed-money",
    /* #724: the row is a county's uncashed cheques, not the state-held escheated-property list the
       product is named for. The slug stays because it names the committed snapshot files and their
       hashes; the display name is the product's name. */
    name: "Uncashed cheques",
    datasetClass: "uncashed-cheques",
    domain: "data.ramseycountymn.gov",
    resourceId: "ea8s-irrm",
    keyField: "payee_id",
  },
  {
    slug: "sf-green-roofs",
    name: "Green Roofs",
    domain: "data.sfgov.org",
    resourceId: "sfnk-6tdn",
    keyField: "objectid",
  },
  {
    slug: "nyc-housing-violations",
    name: "Housing Maintenance Code Violations",
    domain: "data.cityofnewyork.us",
    resourceId: "wvxf-dwi5",
    keyField: "violationid",
  },
  {
    slug: "seattle-building-permits",
    name: "Building Permits",
    domain: "data.seattle.gov",
    resourceId: "76t5-zqzr",
    keyField: "permitnum",
  },
  {
    slug: "colorado-business-entities",
    name: "Business Entities in Colorado",
    domain: "data.colorado.gov",
    resourceId: "4ykn-tg5h",
    keyField: "entityid",
  },
  {
    slug: "chicago-crimes",
    name: "Crimes — 2001 to Present",
    domain: "data.cityofchicago.org",
    resourceId: "ijzp-q8t2",
    keyField: "id",
  },
  {
    slug: "la-active-businesses",
    name: "Listing of Active Businesses",
    domain: "data.lacity.org",
    resourceId: "6rrh-rzua",
    keyField: "location_account",
  },
  {
    slug: "wa-provider-credentials",
    name: "Health Care Provider Credential Data",
    domain: "data.wa.gov",
    resourceId: "qxh8-f4bd",
    keyField: "credentialnumber",
  },
];

export const PROJECTION_DISCLAIMER =
  "A change on this page is what the history shows — a difference between two dated captures — not a claim about the source's accuracy.";

/** 4x4 Socrata resource ids are lower-case alphanumerics: `abcd-1234`. */
export function isResourceId(value) {
  return typeof value === "string" && /^[a-z0-9]{4}-[a-z0-9]{4}$/.test(value);
}

/** Recursively sort object keys; arrays keep their order. This is the hash contract. */
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function sha256(text) {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/**
 * The one hash definition: sha256 over the canonical JSON of the rows array.
 * `rows` need not already be canonical; two row arrays with the same values hash the same.
 */
export function hashRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError("hashRows expects an array of rows");
  return sha256(canonicalJson(rows));
}

export function snapshotIdFor(slug, date) {
  return `${slug}@${date}`;
}

/** ISO timestamp -> `YYYY-MM-DD` in UTC. Accepts a plain date and returns it unchanged. */
export function utcDate(value = new Date()) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`not a date: ${String(value)}`);
  return date.toISOString().slice(0, 10);
}

export function snapshotPath(slug, date) {
  return `${SNAPSHOT_DIR}/${slug}/${date}.json`;
}

export function diffPath(slug, date) {
  return `${SNAPSHOT_DIR}/${slug}/${date}.diff.json`;
}

/** The exact rows URL is recorded in the manifest; no reader has to reconstruct it. */
export function rowsApiUrl(dataset, cap = SNAPSHOT_ROW_CAP) {
  const url = new URL(`https://${dataset.domain}/resource/${dataset.resourceId}.json`);
  url.searchParams.set("$order", dataset.keyField);
  url.searchParams.set("$limit", String(cap));
  return url.toString();
}

export function countApiUrl(dataset) {
  const url = new URL(`https://${dataset.domain}/resource/${dataset.resourceId}.json`);
  url.searchParams.set("$select", `count(*) as n, count(distinct ${dataset.keyField}) as u`);
  return url.toString();
}

export function metadataApiUrl(dataset) {
  return `https://${dataset.domain}/api/views/${dataset.resourceId}.json`;
}

/**
 * Normalise the portal's licence metadata and apply #1265's admission rule.
 *
 * `licenseId` is the Socrata field that decides admission; the human-readable `license.name`
 * and `termsLink` are kept only as display metadata. A dataset is admitted only when that id
 * is on the written allowlist. `SEE_TERMS_OF_USE` and an absent field are both refused and
 * reported as "licence not stated"; no terms page is ever read.
 */
export function normalizeLicence(metadata, allowlist = loadAllowlist()) {
  const licence = metadata?.license ?? null;
  const admission = admitDataset(metadata ?? {}, allowlist);
  const published = Boolean(licence && (licence.name || licence.termsLink));
  return {
    licenseId: admission.id,
    admitted: admission.admitted,
    report: admission.report,
    reason: admission.reason,
    source: admission.source,
    published,
    name: licence?.name ?? null,
    termsLink: licence?.termsLink ?? null,
    note: admission.admitted ? null : admission.reason,
  };
}

function keyString(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}

/**
 * Diff two snapshot documents on the dataset's own id field.
 *
 * `removed` means "no longer inside the captured window", because a capped capture cannot prove a
 * row left the portal. The label is deliberate and the manifest records the cap.
 */
export function diffSnapshots(before, after) {
  if (!before || !after) throw new TypeError("diffSnapshots needs two snapshot documents");
  const keyField = after.keyField ?? before.keyField;
  if (!keyField) throw new TypeError("snapshot has no keyField");
  if (before.keyField && before.keyField !== keyField) {
    throw new Error(`cannot diff snapshots with different key fields (${before.keyField} vs ${keyField})`);
  }
  const beforeRows = indexRows(before.rows, keyField, before.snapshotId);
  const afterRows = indexRows(after.rows, keyField, after.snapshotId);

  const added = [];
  const removed = [];
  const changed = [];
  for (const [key, row] of afterRows) {
    if (!beforeRows.has(key)) {
      added.push({ key, row });
      continue;
    }
    const oldRow = beforeRows.get(key);
    const oldCanon = canonicalJson(oldRow);
    const newCanon = canonicalJson(row);
    if (oldCanon === newCanon) continue;
    const fields = [];
    const fieldNames = [...new Set([...Object.keys(oldRow), ...Object.keys(row)])].sort();
    for (const field of fieldNames) {
      if (canonicalJson(oldRow[field]) === canonicalJson(row[field])) continue;
      fields.push({ field, from: oldRow[field] ?? null, to: row[field] ?? null });
    }
    changed.push({ key, fields });
  }
  for (const [key, row] of beforeRows) {
    if (!afterRows.has(key)) removed.push({ key, row });
  }
  added.sort((a, b) => a.key.localeCompare(b.key));
  removed.sort((a, b) => a.key.localeCompare(b.key));
  changed.sort((a, b) => a.key.localeCompare(b.key));

  return {
    keyField,
    from: before.snapshotId,
    to: after.snapshotId,
    counts: { added: added.length, removed: removed.length, changed: changed.length },
    added,
    removed,
    changed,
  };
}

function indexRows(rows, keyField, label) {
  if (!Array.isArray(rows)) throw new TypeError(`${label}: rows is not an array`);
  const map = new Map();
  for (const row of rows) {
    const key = keyString(row?.[keyField]);
    if (!key) throw new Error(`${label}: a row has no ${keyField}`);
    if (map.has(key)) throw new Error(`${label}: duplicate ${keyField} ${key}`);
    map.set(key, row);
  }
  return map;
}

/** Recompute a snapshot's hash from its rows and report whether the file is what it says it is. */
export function verifySnapshot(doc) {
  const problems = [];
  if (!doc || typeof doc !== "object") return { ok: false, problems: ["snapshot is not an object"] };
  if (!doc.snapshotId) problems.push("snapshotId is missing");
  if (!doc.dataset) problems.push("dataset is missing");
  if (!doc.keyField) problems.push("keyField is missing");
  if (!Array.isArray(doc.rows)) problems.push("rows is not an array");
  if (!doc.contentHash) problems.push("contentHash is missing");
  if (Array.isArray(doc.rows) && doc.contentHash) {
    const actual = hashRows(doc.rows);
    if (actual !== doc.contentHash) problems.push(`content hash mismatch: file says ${doc.contentHash}, rows hash to ${actual}`);
  }
  if (Array.isArray(doc.rows) && Number.isInteger(doc.capturedRows) && doc.capturedRows !== doc.rows.length) {
    problems.push(`capturedRows is ${doc.capturedRows} but the file holds ${doc.rows.length} rows`);
  }
  return { ok: problems.length === 0, problems };
}

/** The newest snapshots first, as the manifest stores them. */
function sortedSnapshots(dataset) {
  return [...(dataset.snapshots ?? [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function historyWindow(manifest) {
  const dates = [];
  for (const dataset of manifest.datasets ?? []) {
    for (const snapshot of dataset.snapshots ?? []) if (snapshot.date) dates.push(snapshot.date);
  }
  if (!dates.length) return { from: null, to: null, captures: 0, days: 0, status: "empty", label: "no capture yet" };
  dates.sort();
  const from = dates[0];
  const to = dates[dates.length - 1];
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  const status = from === to ? "single_capture" : "open";
  return {
    from,
    to,
    captures: new Set(dates).size,
    days,
    status,
    label: from === to ? `${from} (first capture; the diff is empty until a second capture exists)` : `${from} → ${to}`,
  };
}

/**
 * Given a record key and a date, return the capture that served it.
 *
 * `snapshotDocuments` are the parsed files (rows included). The newest eligible capture wins; a key
 * absent from it is not searched further back by default, because the answer to "what did this say
 * on date D" is the capture that covered D. `searchEarlier: true` returns the most recent capture
 * that did contain the key, with `coveredBy` naming the capture that was current on the date.
 */
export function resolveRecord(manifest, snapshotDocuments, query) {
  const { dataset: slug, key, date = utcDate(), searchEarlier = false } = query ?? {};
  if (!slug) throw new TypeError("resolveRecord needs a dataset slug");
  if (key === undefined || key === null || key === "") throw new TypeError("resolveRecord needs a key");
  const asked = utcDate(date);
  const dataset = (manifest.datasets ?? []).find((entry) => entry.slug === slug);
  if (!dataset) return { found: false, reason: "unknown_dataset", dataset: slug, key: String(key), date: asked };

  const byId = new Map((snapshotDocuments ?? []).map((doc) => [doc.snapshotId, doc]));
  const eligible = sortedSnapshots(dataset).filter((snapshot) => snapshot.date <= asked);
  if (!eligible.length) {
    return {
      found: false,
      reason: "before_first_snapshot",
      dataset: slug,
      key: String(key),
      date: asked,
      firstSnapshot: sortedSnapshots(dataset).at(-1)?.snapshotId ?? null,
    };
  }

  const tried = [];
  for (const snapshot of eligible) {
    const doc = byId.get(snapshot.snapshotId);
    if (!doc) {
      tried.push({ snapshotId: snapshot.snapshotId, reason: "file_not_loaded" });
      continue;
    }
    const integrity = verifySnapshot(doc);
    if (!integrity.ok) return { found: false, reason: "content_hash_mismatch", dataset: slug, key: String(key), date: asked, snapshotId: snapshot.snapshotId, problems: integrity.problems };
    const row = doc.rows.find((candidate) => keyString(candidate[doc.keyField]) === String(key));
    if (row) {
      return {
        found: true,
        dataset: slug,
        key: String(key),
        date: asked,
        snapshotId: snapshot.snapshotId,
        snapshotDate: snapshot.date,
        contentHash: doc.contentHash,
        file: snapshot.file,
        row,
        coveredBy: eligible[0].snapshotId,
      };
    }
    tried.push({ snapshotId: snapshot.snapshotId, reason: "key_not_in_snapshot" });
    if (!searchEarlier) break;
  }
  return { found: false, reason: "not_in_snapshot", dataset: slug, key: String(key), date: asked, tried, coveredBy: eligible[0].snapshotId };
}

/**
 * The page projection. Generated from the manifest, never hand-written, and the guard compares the
 * committed file to this function's output. It carries the copy so the page has no prose literals
 * that can drift from the data.
 */
export function projectManifest(manifest) {
  const window = historyWindow(manifest);
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: manifest.generatedAt ?? null,
    cap: manifest.cap ?? SNAPSHOT_ROW_CAP,
    historyWindow: window,
    copy: {
      historyWindow: window.from
        ? `History window: ${window.from}${window.to === window.from ? " (first and latest capture)" : ` → ${window.to}`} · ${window.captures} capture${window.captures === 1 ? "" : "s"}`
        : "History window: no capture yet",
      disclaimer: PROJECTION_DISCLAIMER,
      baseline:
        "The diff is empty until a second capture exists. A single capture is a baseline, not a completed history.",
      cap: `Each capture keeps the first ${manifest.cap ?? SNAPSHOT_ROW_CAP} rows ordered by the dataset's own key; the full source row count is recorded beside it.`,
    },
    datasets: (manifest.datasets ?? []).map((dataset) => {
      const snapshots = sortedSnapshots(dataset);
      const latest = snapshots[0] ?? null;
      return {
        slug: dataset.slug,
        name: dataset.name,
        domain: dataset.domain,
        resourceId: dataset.resourceId,
        keyField: dataset.keyField,
        licence:
          dataset.licence?.admitted === false
            ? dataset.licence?.report ?? "licence not stated"
            : dataset.licence?.name ?? dataset.licence?.licenseId ?? (dataset.licence?.published ? "published (unnamed)" : "licence not stated"),
        licenceTerms: dataset.licence?.termsLink ?? null,
        sourceRowCount: dataset.sourceRowCount ?? null,
        captures: snapshots.length,
        latestSnapshot: latest?.snapshotId ?? null,
        latestDate: latest?.date ?? null,
        latestHash: latest?.contentHash ?? null,
        capturedRows: latest?.capturedRows ?? 0,
        diff: latest?.diff ?? { status: "baseline", added: 0, removed: 0, changed: 0 },
      };
    }),
  };
}

/**
 * The manifest guard's rules. Returns a list of problems; empty means valid. Offline and pure so a
 * negative case can be exercised in the test without touching the committed files.
 */
export function validateManifest(manifest, { files = new Map(), projection = null, allowlist = loadAllowlist() } = {}) {
  const problems = [];
  if (!manifest || typeof manifest !== "object") return ["manifest is not an object"];
  if (manifest.schemaVersion !== SCHEMA_VERSION) problems.push(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (!Number.isInteger(manifest.cap) || manifest.cap < 1 || manifest.cap > 1000) problems.push("cap must be an integer between 1 and 1000");
  const datasets = manifest.datasets;
  if (!Array.isArray(datasets) || datasets.length < 5 || datasets.length > 10) {
    problems.push(`datasets must hold 5–10 entries (found ${Array.isArray(datasets) ? datasets.length : "none"})`);
  }
  const seenSlugs = new Set();
  for (const dataset of datasets ?? []) {
    const label = dataset.slug ?? "unnamed";
    if (!dataset.slug) problems.push("a dataset has no slug");
    if (seenSlugs.has(dataset.slug)) problems.push(`${label}: duplicate slug`);
    seenSlugs.add(dataset.slug);
    if (!isResourceId(dataset.resourceId)) problems.push(`${label}: resourceId is not a Socrata 4x4 id`);
    if (!dataset.domain) problems.push(`${label}: domain is missing`);
    if (!dataset.keyField) problems.push(`${label}: keyField is missing`);
    if (!dataset.licence || typeof dataset.licence !== "object") problems.push(`${label}: licence is missing`);
    else {
      /* #1265: the corpus admits a dataset only when its licenseId is on the written allowlist. */
      if (dataset.licence.licenseId === undefined || dataset.licence.licenseId === null || dataset.licence.licenseId === "") {
        problems.push(`${label}: licence not stated — licenseId is absent`);
      } else {
        const admission = admitDataset({ licenseId: dataset.licence.licenseId }, allowlist);
        if (!admission.admitted) problems.push(`${label}: ${admission.report} — ${admission.reason} (licenseId ${dataset.licence.licenseId})`);
      }
      if (dataset.licence.admitted === false) problems.push(`${label}: licence.admitted is false for a dataset in the manifest`);
      if (typeof dataset.licence.report === "string" && dataset.licence.report.length > 0) {
        problems.push(`${label}: an admitted licence must not carry the refusal report ${JSON.stringify(dataset.licence.report)}`);
      }
      if (typeof dataset.licence.published !== "boolean") problems.push(`${label}: licence must record whether the portal published one`);
    }
    if (!Number.isInteger(dataset.sourceRowCount) || dataset.sourceRowCount < 0) problems.push(`${label}: sourceRowCount must be the portal's own count`);
    if (!Array.isArray(dataset.snapshots) || dataset.snapshots.length === 0) {
      problems.push(`${label}: no snapshot captured`);
      continue;
    }
    const snapshots = dataset.snapshots;
    for (let index = 0; index < snapshots.length; index += 1) {
      const snapshot = snapshots[index];
      const sid = snapshot.snapshotId ?? `${label}#${index}`;
      if (!snapshot.snapshotId) problems.push(`${label}: a snapshot has no snapshotId`);
      if (!snapshot.date || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.date)) problems.push(`${sid}: date is not YYYY-MM-DD`);
      if (snapshot.snapshotId && snapshot.snapshotId !== snapshotIdFor(dataset.slug, snapshot.date)) {
        problems.push(`${sid}: snapshotId does not match <slug>@<date>`);
      }
      if (!snapshot.file) problems.push(`${sid}: file is missing`);
      if (!snapshot.contentHash) problems.push(`${sid}: contentHash is missing`);
      if (!Number.isInteger(snapshot.capturedRows) || snapshot.capturedRows > manifest.cap) problems.push(`${sid}: capturedRows must be an integer no larger than the cap`);
      if (snapshot.sourceRowCount < snapshot.capturedRows) problems.push(`${sid}: sourceRowCount is smaller than the captured rows`);
      const doc = files.get(snapshot.snapshotId);
      if (!doc) {
        problems.push(`${sid}: snapshot file was not supplied to the guard`);
      } else {
        const integrity = verifySnapshot(doc);
        for (const problem of integrity.problems) problems.push(`${sid}: ${problem}`);
        if (doc.contentHash && snapshot.contentHash && doc.contentHash !== snapshot.contentHash) problems.push(`${sid}: manifest hash differs from the file's`);
        if (doc.rows?.length !== snapshot.capturedRows) problems.push(`${sid}: manifest capturedRows differs from the file`);
        if (doc.dataset !== dataset.slug) problems.push(`${sid}: file dataset is ${doc.dataset}, expected ${dataset.slug}`);
      }
      if (index === 0) {
        if (snapshot.diff?.status !== "baseline") problems.push(`${sid}: the first capture must be a baseline`);
        if ((snapshot.diff?.added ?? 0) + (snapshot.diff?.removed ?? 0) + (snapshot.diff?.changed ?? 0) !== 0) {
          problems.push(`${sid}: a baseline must have an empty diff`);
        }
        if (snapshot.diff?.base) problems.push(`${sid}: a baseline cannot name a base snapshot`);
        if (snapshot.diff?.file) problems.push(`${sid}: a baseline cannot have a diff file`);
      } else {
        if (snapshot.diff?.status !== "computed") problems.push(`${sid}: a later capture must have a computed diff`);
        const previous = snapshots[index - 1];
        if (snapshot.diff?.base !== previous?.snapshotId) problems.push(`${sid}: diff base must be the previous capture`);
        const diffDoc = snapshot.diff?.file ? files.get(`diff:${snapshot.snapshotId}`) : null;
        if (!snapshot.diff?.file) problems.push(`${sid}: a computed diff must point at its diff file`);
        else if (!diffDoc) problems.push(`${sid}: diff file ${snapshot.diff.file} was not supplied to the guard`);
        else {
          const counts = diffDoc.counts ?? {};
          for (const kind of ["added", "removed", "changed"]) {
            if (counts[kind] !== snapshot.diff?.[kind]) problems.push(`${sid}: diff ${kind} count does not match the diff file`);
            if ((diffDoc[kind]?.length ?? 0) !== counts[kind]) problems.push(`${sid}: diff file ${kind} length does not match its own count`);
          }
          const before = files.get(previous?.snapshotId);
          const after = files.get(snapshot.snapshotId);
          if (before && after) {
            const recomputed = diffSnapshots(before, after);
            for (const kind of ["added", "removed", "changed"]) {
              if (recomputed.counts[kind] !== counts[kind]) problems.push(`${sid}: diff ${kind} does not recompute from the two snapshots`);
            }
          }
        }
      }
    }
  }
  const derivedWindow = historyWindow(manifest);
  const stated = manifest.historyWindow;
  if (!stated) problems.push("historyWindow is missing");
  else if (stated.from !== derivedWindow.from || stated.to !== derivedWindow.to || stated.captures !== derivedWindow.captures) {
    problems.push("historyWindow does not match the snapshots");
  }
  if (projection) {
    const expected = projectManifest(manifest);
    if (canonicalJson(projection) !== canonicalJson(expected)) problems.push(`${PROJECTION_PATH} is out of date — run node bin/socrata-snapshot.mjs --project`);
  }
  return problems;
}

/** The manifest object, given dataset entries. Used by the fetcher and by fixtures. */
export function buildManifest({ datasets, refused = [], generatedAt = new Date().toISOString(), cap = SNAPSHOT_ROW_CAP }) {
  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt,
    cap,
    refused,
    note: "Dated, hashed captures of public Socrata datasets. A dataset is admitted only when its licenseId is on docs/state/licence-allowlist.json; SEE_TERMS_OF_USE and an absent field are refused as 'licence not stated'. The diff is a change record between two captures, not a claim about the source's accuracy. A first capture is a baseline with an empty diff; no second snapshot is seeded.",
    datasets,
  };
  manifest.historyWindow = historyWindow(manifest);
  return manifest;
}
