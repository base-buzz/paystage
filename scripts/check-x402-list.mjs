#!/usr/bin/env node
/**
 * Verify the x402-list.com snapshot, its generated summary, its series line, the census diff and
 * the daily schedule — all from committed bytes (no network, no ops volume).
 *
 * The failures this guards against: a short page stored as a complete walk; a licence or
 * attribution that changed upstream and was silently carried; the missing-host list drifting from
 * the rows and the census; a third-party status being relabelled as our liveness claim; and a
 * scheduled workflow that swallows a failed fetch and reports green.
 *
 *   node scripts/check-x402-list.mjs
 *
 * Exit 0 every copy re-derives · 1 a snapshot/summary/series/schedule figure disagrees ·
 * 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  ASSESSMENT_EXCLUDED_FAMILIES,
  ASSESSMENT_FAMILIES,
  ASSESSMENT_NOTE,
  CENSUS_HOSTS_SCHEMA,
  SUMMARY_SCHEMA,
  TRACTION_MEASURE_FIELDS,
  TRACTION_SCHEMA,
  SERIES_SCHEMA,
  X402_LIST_ATTRIBUTION,
  X402_LIST_HOST_SOURCE,
  X402_LIST_LICENSE,
  X402_LIST_SCHEMA,
  X402_LIST_SOURCE,
  censusFromInputs,
  copyGuardProblems,
  deriveCensusDiff,
  deriveHosts,
  deriveSummaryFromSnapshot,
  diffOutsideCensus,
  MissingDenominatorError,
  normalizeSettlementShare,
  pageUrl,
  seriesLineFromSummary,
} from "./lib/x402-list.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = join(ROOT, "data/x402-list");
const GENERATED = join(ROOT, "apps/console/src/lib/x402-list.generated.json");
const SERIES = join(ROOT, "apps/console/src/lib/x402-list.series.jsonl");
const WORKFLOW = join(ROOT, ".github/workflows/x402-list-daily.yml");

const problems = [];
const fail = (message) => problems.push(message);

function readJson(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function datedSnapshots() {
  if (!existsSync(DATA_DIR)) return [];
  return readdirSync(DATA_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
    .map((name) => name.replace(/\.json\.gz$/, ""))
    .sort();
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function loadSnapshot(day) {
  const path = join(DATA_DIR, `${day}.json.gz`);
  const gz = readFileSync(path);
  const text = gunzipSync(gz).toString("utf8");
  return { path, gz, text, snapshot: JSON.parse(text) };
}

/** Newest dated traction reconciliation input (it carries its own read date beside the snapshot). */
function loadTractionInput() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^traction-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^traction-|\.json$/g, ""))
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `traction-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list traction input");
}

/** Newest dated settlement-share read (#1571): x402-list's share of its own sum beside x402stats' raw total. */
function loadSettlementInput() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^settlement-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^settlement-|\.json$/g, ""))
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `settlement-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list settlement input");
}

/** Newest dated agreement audit input at or before the snapshot date, if one is committed. */
function loadAgreementInput(day) {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^agreement-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^agreement-|\.json$/g, ""))
    .filter((entry) => entry <= day)
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `agreement-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list agreement input");
}

const days = datedSnapshots();
if (days.length === 0) {
  console.error("check-x402-list: no dated x402-list snapshot in data/x402-list");
  process.exit(2);
}
const newestDay = days[days.length - 1];
let loaded;
try {
  loaded = loadSnapshot(newestDay);
} catch (error) {
  console.error(`check-x402-list: unreadable snapshot ${newestDay}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const { snapshot, text: snapshotText, gz: snapshotGz } = loaded;

// 1. The snapshot proves it closed and is the dated file it says it is.
if (snapshot.schema !== X402_LIST_SCHEMA) fail(`snapshot schema is ${String(snapshot.schema)}, expected ${X402_LIST_SCHEMA}`);
if (String(snapshot.at) !== newestDay) fail(`snapshot at ${snapshot.at} does not match its dated file ${newestDay}`);
if (snapshot.complete !== true) fail("snapshot complete is not true");
if (!Number.isInteger(snapshot.sourceTotal) || !Number.isInteger(snapshot.fetched) || snapshot.fetched !== snapshot.sourceTotal) {
  fail(`snapshot fetched ${snapshot.fetched} != sourceTotal ${snapshot.sourceTotal}`);
}
if (!Array.isArray(snapshot.services) || !Array.isArray(snapshot.hosts) || !Array.isArray(snapshot.pages)) {
  fail("snapshot is missing services[]/hosts[]/pages[]");
}

// 2. Attribution, licence and source are present and exact.
if (snapshot.assessmentNote !== ASSESSMENT_NOTE) {
  fail("snapshot assessmentNote is missing or stale");
}
if (snapshot.attribution !== X402_LIST_ATTRIBUTION) {
  fail(`snapshot attribution is ${JSON.stringify(snapshot.attribution)}, expected ${JSON.stringify(X402_LIST_ATTRIBUTION)}`);
}
if (snapshot.license !== X402_LIST_LICENSE) fail(`snapshot license is ${JSON.stringify(snapshot.license)}`);
if (snapshot.source?.name !== X402_LIST_SOURCE.name) fail(`snapshot source.name is ${JSON.stringify(snapshot.source?.name)}`);
if (!String(snapshot.source?.url ?? "").includes("x402-list.com")) fail("snapshot source.url does not name x402-list.com");
if (snapshot.source?.attribution !== X402_LIST_ATTRIBUTION) fail("snapshot source.attribution is not the CC BY 4.0 line");
if (snapshot.source?.attributionRequired !== true) fail("snapshot source.attributionRequired is not true");
if (!String(snapshot.source?.license ?? "").match(/^CC-BY-4\.0$/i)) fail("snapshot source.license is not CC-BY-4.0");

// 3. Every page in the ledger is whole and the walk closes to meta.total.
if (!Number.isInteger(snapshot.meta?.total) || snapshot.meta.total !== snapshot.sourceTotal) {
  fail(`snapshot meta.total ${String(snapshot.meta?.total)} != sourceTotal ${String(snapshot.sourceTotal)}`);
}
if (!Number.isInteger(snapshot.meta?.totalPages) || snapshot.pages.length !== snapshot.meta.totalPages) {
  fail(`page ledger has ${snapshot.pages?.length} page(s), meta.totalPages is ${String(snapshot.meta?.totalPages)}`);
}
let pageRows = 0;
for (const [index, page] of (snapshot.pages ?? []).entries()) {
  const expectedPage = index + 1;
  if (page.page !== expectedPage) fail(`page ${index} is numbered ${page.page}, expected ${expectedPage}`);
  if (page.perPage !== snapshot.meta?.perPage) fail(`page ${page.page} perPage ${page.perPage} != ${snapshot.meta?.perPage}`);
  if (page.total !== snapshot.sourceTotal) fail(`page ${page.page} total ${page.total} != snapshot total ${snapshot.sourceTotal}`);
  const expectedRows = Math.min(page.perPage, Math.max(0, snapshot.sourceTotal - (page.page - 1) * page.perPage));
  if (page.rows !== expectedRows) fail(`page ${page.page} recorded ${page.rows} rows, expected ${expectedRows} (partial page)`);
  if (page.url !== pageUrl(snapshot.source?.url ?? X402_LIST_SOURCE.url, { page: page.page, perPage: page.perPage })) {
    fail(`page ${page.page} url ${page.url} does not match the paginated source URL`);
  }
  pageRows += Number(page.rows ?? 0);
}
if (pageRows !== snapshot.fetched) fail(`page ledger sums to ${pageRows}, fetched is ${snapshot.fetched}`);

// 4. Rows and hosts re-derive; status stays a third-party status, never a liveness claim.
const services = Array.isArray(snapshot.services) ? snapshot.services : [];
if (services.length + Number(snapshot.duplicatesDropped ?? 0) !== snapshot.fetched) {
  fail(`snapshot services ${services.length} + duplicates ${Number(snapshot.duplicatesDropped ?? 0)} != fetched ${snapshot.fetched}`);
}
if (!String(snapshot.statusNote ?? "").match(/not a liveness/i)) {
  fail("snapshot statusNote does not say the status is not a liveness claim");
}
for (const service of services) {
  if (!Array.isArray(service.source) || !service.source.includes(X402_LIST_HOST_SOURCE)) {
    fail(`service ${String(service.slug)} source does not include ${X402_LIST_HOST_SOURCE}`);
  }
  if (typeof service.status !== "string" || service.status.trim() === "") {
    fail(`service ${String(service.slug)} has no carried status`);
  }
  if (service.statusSource !== X402_LIST_SOURCE.name) {
    fail(`service ${String(service.slug)} statusSource is ${JSON.stringify(service.statusSource)}`);
  }
  if (Object.hasOwn(service, "live") || Object.hasOwn(service, "alive")) {
    fail(`service ${String(service.slug)} carries a live/alive flag — status must stay x402-list.com's status field`);
  }

  // The five list-exposed assessment families carry source x402-list and the read date;
  // synthesis/summary is not a stored measured family, site/domain were not fetched.
  const assessment = service.assessment;
  if (!assessment || typeof assessment !== "object" || Array.isArray(assessment)) {
    fail(`service ${String(service.slug)} has no assessment object`);
    continue;
  }
  if (canonical(assessment.families) !== canonical(ASSESSMENT_FAMILIES)) {
    fail(`service ${String(service.slug)} assessment families ${JSON.stringify(assessment.families)} != ${JSON.stringify(ASSESSMENT_FAMILIES)}`);
  }
  for (const excluded of ASSESSMENT_EXCLUDED_FAMILIES) {
    if (Object.hasOwn(assessment, excluded)) {
      fail(`service ${String(service.slug)} stores ${excluded} as a measured assessment family`);
    }
  }
  if (Object.hasOwn(assessment, "summary")) {
    fail(`service ${String(service.slug)} stores summary/synthesis as a measured assessment family`);
  }
  if (Object.hasOwn(assessment, "site") || Object.hasOwn(assessment, "domain")) {
    fail(`service ${String(service.slug)} stores a site/domain family without the metered detail read`);
  }
  for (const family of ASSESSMENT_FAMILIES) {
    const value = assessment[family];
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      fail(`service ${String(service.slug)} is missing assessment family ${family}`);
      continue;
    }
    if (value.source !== X402_LIST_HOST_SOURCE) {
      fail(`service ${String(service.slug)} assessment.${family}.source is ${JSON.stringify(value.source)}, expected ${X402_LIST_HOST_SOURCE}`);
    }
    if (typeof value.readAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value.readAt)) {
      fail(`service ${String(service.slug)} assessment.${family} has no read date`);
    }
    if (value.readDate !== String(value.readAt).slice(0, 10)) {
      fail(`service ${String(service.slug)} assessment.${family}.readDate does not match readAt`);
    }
  }
  const traction = assessment.traction;
  if (traction && typeof traction === "object") {
    if (typeof traction.status !== "string" || traction.status.trim() === "") {
      fail(`service ${String(service.slug)} assessment.traction has no status`);
    } else if (traction.status !== "measured") {
      for (const field of TRACTION_MEASURE_FIELDS) {
        if (traction[field] !== null && traction[field] !== undefined) {
          fail(`service ${String(service.slug)} unmeasured traction (${traction.status}) stores ${field}=${JSON.stringify(traction[field])} instead of null`);
        }
      }
    }
  }
  if (assessment.risk && typeof assessment.risk === "object" && !/not a PayStage verdict/i.test(String(assessment.risk.note ?? ""))) {
    fail(`service ${String(service.slug)} assessment.risk does not say the directory flag is not a PayStage verdict`);
  }
}
const derivedHosts = deriveHosts(services);
if (canonical(snapshot.hosts) !== canonical(derivedHosts)) {
  fail("snapshot hosts[] does not re-derive from the service rows");
}
for (const host of snapshot.hosts ?? []) {
  if (!Array.isArray(host.source) || !host.source.includes(X402_LIST_HOST_SOURCE)) {
    fail(`host ${String(host.host)} source does not include ${X402_LIST_HOST_SOURCE}`);
  }
  if (Object.hasOwn(host, "live") || Object.hasOwn(host, "alive")) {
    fail(`host ${String(host.host)} carries a live/alive flag`);
  }
  if (!host.statuses || typeof host.statuses !== "object" || Object.values(host.statuses).reduce((a, b) => a + b, 0) !== host.serviceCount) {
    fail(`host ${String(host.host)} status counts do not sum to its serviceCount`);
  }
}

// 5. The census join and the outside-census diff re-derive from the stored census input.
const censusRel = snapshot.census?.hostSource;
const censusPath = censusRel ? join(ROOT, censusRel) : null;
let census = null;
if (!censusPath || !existsSync(censusPath)) {
  fail(`snapshot census.hostSource ${JSON.stringify(censusRel)} is missing`);
} else {
  const censusDoc = readJson(censusPath, "census host list");
  if (censusDoc) {
    if (censusDoc.schema !== CENSUS_HOSTS_SCHEMA) fail(`census file schema is ${String(censusDoc.schema)}`);
    if (censusDoc.at !== snapshot.census?.at) fail(`census file at ${censusDoc.at} != snapshot census.at ${snapshot.census?.at}`);
    try {
      census = censusFromInputs({ censusDoc, hostSource: censusRel });
    } catch (error) {
      fail(`census input is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
if (census) {
  const derivedCensus = deriveCensusDiff(derivedHosts, census);
  for (const key of ["at", "source", "snapshot", "hostSource", "hosts", "hostsInCensus", "hostsOutsideCensus"]) {
    if (canonical(snapshot.census?.[key] ?? null) !== canonical(derivedCensus[key] ?? null)) {
      fail(`snapshot census.${key} ${JSON.stringify(snapshot.census?.[key])} != derived ${JSON.stringify(derivedCensus[key])}`);
    }
  }
  if (canonical(snapshot.census?.outsideCensus) !== canonical(derivedCensus.outsideCensus)) {
    fail("snapshot census.outsideCensus does not re-derive from the host rows and the census");
  }
  const hostSet = new Set(derivedHosts.map((row) => row.host));
  for (const host of derivedCensus.outsideCensus) {
    if (!hostSet.has(host)) fail(`outside-census host ${host} is not in the host rows`);
  }
}

const previousDay = days.length > 1 ? days[days.length - 2] : null;
let previousSnapshot = null;
if (previousDay) {
  try {
    previousSnapshot = loadSnapshot(previousDay).snapshot;
  } catch (error) {
    fail(`unreadable previous snapshot ${previousDay}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
const expectedDiff = diffOutsideCensus(
  previousSnapshot?.census?.outsideCensus ?? null,
  snapshot.census?.outsideCensus ?? [],
  previousSnapshot?.at ?? null,
);
if (canonical(snapshot.diff) !== canonical(expectedDiff)) {
  fail(`snapshot diff ${JSON.stringify(snapshot.diff)} != re-derived ${JSON.stringify(expectedDiff)}`);
}

// 6. The generated summary re-derives from the snapshot and census.
const generated = readJson(GENERATED, "generated x402-list summary");
const agreementInput = loadAgreementInput(newestDay);
const tractionInput = loadTractionInput();
const settlementInput = loadSettlementInput();
let derived = null;
if (census) {
  try {
    derived = deriveSummaryFromSnapshot(snapshot, census, { agreement: agreementInput, traction: tractionInput, settlement: settlementInput });
  } catch (error) {
    fail(`summary cannot be re-derived: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (derived && generated) {
  if (generated.schema !== SUMMARY_SCHEMA) fail(`generated schema is ${String(generated.schema)}`);
  if (generated.at !== snapshot.at) fail(`generated at ${generated.at} != snapshot at ${snapshot.at}`);
  if (generated.attribution !== X402_LIST_ATTRIBUTION) fail("generated summary attribution is not the CC BY 4.0 line");
  if (generated.assessmentNote !== ASSESSMENT_NOTE) fail("generated summary assessmentNote is missing or stale");
  if (generated.assessments?.source !== X402_LIST_HOST_SOURCE) fail("generated assessments.source is not x402-list");
  if (!generated.assessments?.readAt) fail("generated assessments has no read date");
  if (generated.license !== X402_LIST_LICENSE) fail("generated summary license is not CC-BY-4.0");
  if (!String(generated.statusNote ?? "").match(/not a liveness/i)) fail("generated summary statusNote does not deny liveness");
  if (generated.sourceTotal !== snapshot.sourceTotal || generated.fetched !== snapshot.fetched || generated.complete !== true) {
    fail(`generated proof (${generated.fetched}/${generated.sourceTotal}/${generated.complete}) != snapshot`);
  }
  if (generated.snapshot?.path !== `data/x402-list/${newestDay}.json.gz`) {
    fail(`generated snapshot.path ${JSON.stringify(generated.snapshot?.path)} does not name the dated snapshot`);
  }
  if (generated.snapshot?.sha256 !== createHash("sha256").update(snapshotText).digest("hex")) {
    fail("generated snapshot.sha256 does not match the gunzipped snapshot");
  }
  if (generated.snapshot?.fileSha256 !== createHash("sha256").update(snapshotGz).digest("hex")) {
    fail("generated snapshot.fileSha256 does not match the .gz file");
  }
  if (generated.snapshot?.bytes !== snapshotGz.length) fail("generated snapshot.bytes does not match the .gz file");
  const { snapshot: _snapshotMeta, sourceTotal: _st, fetched: _fetched, complete: _complete, ...committedBody } = generated;
  // The proof fields are added by writeProvenArtefact and are compared above; the body must match.
  if (canonical(committedBody) !== canonical(derived)) {
    fail("generated summary body does not re-derive from the snapshot and the census input");
  }
  for (const host of generated.hosts ?? []) {
    if (!Array.isArray(host.source) || !host.source.includes(X402_LIST_HOST_SOURCE)) {
      fail(`generated host ${String(host.host)} source does not include ${X402_LIST_HOST_SOURCE}`);
    }
  }
  if (canonical(generated.outsideCensus) !== canonical(snapshot.census?.outsideCensus ?? [])) {
    fail("generated outsideCensus does not match the snapshot census diff");
  }
  if (generated.counts?.services !== services.length) fail("generated services count does not match the snapshot");
  if (generated.counts?.hosts !== derivedHosts.length) fail("generated hosts count does not match the snapshot");
  if (generated.counts?.imported !== derived.counts.imported) fail("generated imported count does not re-derive from the snapshot");
  if (generated.counts?.importSharePct !== derived.counts.importSharePct) fail("generated import share does not re-derive from the snapshot");
  if (generated.assessments?.complianceGraded !== derived.assessments.complianceGraded) {
    fail("generated graded compliance count does not re-derive from the snapshot");
  }
  if (generated.assessments?.complianceGradeAWithFailedCheck !== derived.assessments.complianceGradeAWithFailedCheck) {
    fail("generated A-grade failed-check count does not re-derive from the snapshot");
  }
  if (!agreementInput) {
    if (generated.agreement !== null) fail("generated agreement block is present but no dated agreement input exists");
  } else if (!generated.agreement) {
    fail("generated summary has no agreement block for the dated agreement input");
  } else {
    const agreement = generated.agreement;
    if (agreement.schema !== "paystage-x402-list-agreement/v1") fail(`generated agreement schema is ${String(agreement.schema)}`);
    if (agreement.at !== agreementInput.at) fail(`generated agreement at ${agreement.at} != input at ${agreementInput.at}`);
    if (agreement.buckets && agreement.overlap !== agreement.buckets.our402Ready + agreement.buckets.our402NotReady) {
      fail("generated agreement overlap does not re-derive from its buckets");
    }
    if (agreement.overlap > 0 && agreement.agreeSharePct !== Math.round((agreement.buckets.our402Ready / agreement.overlap) * 1000) / 10) {
      fail("generated agreement share does not re-derive from its buckets");
    }
    const price = agreement.priceAgreement;
    if (price) {
      const probes = Array.isArray(agreement.priceProbes) ? agreement.priceProbes : [];
      if (price.sampled !== probes.length) fail("generated agreement price sample does not match its probes");
      if (price.exact + price.higherAtProbe.length + price.lowerAtProbe.length + price.unparsed.length !== price.sampled) {
        fail("generated agreement price buckets do not sum to the sample");
      }
      if (price.exact !== derived.agreement?.priceAgreement?.exact) fail("generated agreement exact-price count does not re-derive from its probes");
    }
    const grades = agreement.assessments?.grades ?? {};
    const graded = Object.entries(grades).filter(([grade]) => grade !== "unknown").reduce((sum, [, n]) => sum + n, 0);
    if (agreement.assessments?.graded !== graded) fail("generated agreement graded count does not re-derive from its grades");
    if (agreement.assessments?.gradeAWithFailedCheck !== derived.assessments.complianceGradeAWithFailedCheck) {
      fail("generated agreement A-with-failed-check count disagrees with the snapshot");
    }
    const body = agreement.bodyOnlyV1;
    if (body) {
      if (body.slug !== "hibra-ai-swap") fail(`agreement bodyOnlyV1 names ${JSON.stringify(body.slug)}, expected "hibra-ai-swap"`);
      const row = services.find((service) => service.slug === body.slug);
      if (!row) fail(`generated agreement bodyOnlyV1 slug ${body.slug} is not in the snapshot`);
      else {
        const compliance = row.assessment?.compliance ?? {};
        if (row.paymentReady !== body.paymentReady) fail(`agreement bodyOnlyV1 ${body.slug} paymentReady disagrees with the snapshot`);
        if (compliance.grade !== body.grade) fail(`agreement bodyOnlyV1 ${body.slug} grade disagrees with the snapshot`);
        if (compliance.passed !== body.passed || compliance.total !== body.total) fail(`agreement bodyOnlyV1 ${body.slug} passed/total disagrees with the snapshot`);
        if (canonical(compliance.failedChecks ?? []) !== canonical(body.failedChecks ?? [])) fail(`agreement bodyOnlyV1 ${body.slug} failedChecks disagrees with the snapshot`);
      }
      if (body.paymentRequiredHeader !== false || body.x402Version !== 1 || body.liveStatus !== 402) {
        fail("agreement bodyOnlyV1 must state a v1 body-only 402 with no PAYMENT-REQUIRED header");
      }
    }
  }
}

// 6a. The R656 traction reconciliation re-derives from the dated input and the committed R656
// artifacts (#1691): the per-service sum, stats dedup total, chain split, host split, top services
// and facilitator volumes are checked rather than trusted.
if (!tractionInput) {
  fail("no dated traction reconciliation input in data/x402-list");
} else if (!generated?.traction) {
  fail("generated summary has no traction block for the dated traction input");
} else {
  const t = generated.traction;
  if (t.schema !== TRACTION_SCHEMA) fail(`generated traction schema is ${String(t.schema)}`);
  if (t.at !== tractionInput.at) fail(`generated traction at ${t.at} != input at ${tractionInput.at}`);
  const r656Services = readJson(join(ROOT, "docs/research/r656-x402list-services-2026-12-20.json"), "R656 services artifact");
  if (r656Services && Array.isArray(r656Services.services)) {
    const rows = r656Services.services;
    const measured = rows.filter((row) => row?.traction?.status === "measured");
    const sum = measured.reduce((acc, row) => acc + (Number(row.traction.volume_usd_30d) || 0), 0);
    const tx = measured.reduce((acc, row) => acc + (Number(row.traction.tx_count_30d) || 0), 0);
    const nonzero = measured.filter((row) => (Number(row.traction.volume_usd_30d) || 0) > 0).length;
    if (t.perService?.services !== rows.length) fail(`traction perService.services ${t.perService?.services} != R656 services ${rows.length}`);
    if (t.perService?.measured !== measured.length) fail(`traction perService.measured ${t.perService?.measured} != R656 measured ${measured.length}`);
    if (t.perService?.nonzero !== nonzero) fail(`traction perService.nonzero ${t.perService?.nonzero} != R656 nonzero ${nonzero}`);
    if (t.perService?.txCount30d !== tx) fail(`traction perService.txCount30d ${t.perService?.txCount30d} != R656 tx ${tx}`);
    if (Math.abs(Number(t.perService?.sumUsd30d) - sum) > 0.01) fail(`traction perService.sumUsd30d ${t.perService?.sumUsd30d} != R656 sum ${sum}`);
    const classes = {};
    for (const row of rows) {
      const tr = row?.traction ?? {};
      let key = "none";
      if (tr.status === "measured") {
        const nets = Array.isArray(tr.measured_networks) ? tr.measured_networks.map(String) : [];
        const hasBase = nets.includes("eip155:8453");
        const hasSol = nets.some((net) => net.startsWith("solana:"));
        if (nets.length === 0) key = "none";
        else if (hasBase && hasSol) key = "Base+Solana";
        else if (hasBase && nets.length === 1) key = "Base-only";
        else if (hasSol && nets.length === 1) key = "Solana-only";
        else key = "Base+EVM";
      }
      const bucket = (classes[key] ??= { services: 0, usd30d: 0, txCount30d: 0 });
      bucket.services += 1;
      if (tr.status === "measured") {
        bucket.usd30d += Number(tr.volume_usd_30d) || 0;
        bucket.txCount30d += Number(tr.tx_count_30d) || 0;
      }
    }
    for (const [name, expected] of Object.entries(classes)) {
      const got = t.byNetworkClass?.[name];
      if (!got) {
        fail(`traction byNetworkClass is missing ${name}`);
        continue;
      }
      if (got.services !== expected.services) fail(`traction byNetworkClass.${name}.services ${got.services} != R656 ${expected.services}`);
      if (Math.abs(got.usd30d - expected.usd30d) > 0.02) fail(`traction byNetworkClass.${name}.usd30d ${got.usd30d} != R656 ${expected.usd30d}`);
      if (got.txCount30d !== expected.txCount30d) fail(`traction byNetworkClass.${name}.txCount30d ${got.txCount30d} != R656 ${expected.txCount30d}`);
      const share = Math.round((got.usd30d / t.perService.sumUsd30d) * 1000) / 10;
      if (got.sharePct !== share) fail(`traction byNetworkClass.${name}.sharePct ${got.sharePct} does not re-derive (${share})`);
    }
  }
  const r656Stats = readJson(join(ROOT, "docs/research/r656-x402list-stats-2026-12-20.json"), "R656 stats artifact");
  if (r656Stats?.data?.traction) {
    const sd = r656Stats.data;
    const st = sd.traction;
    for (const [key, expected] of [
      ["volumeUsd30d", st.volume_usd_30d],
      ["settlements30d", st.settlement_count_30d],
      ["measuredServices", st.measured_services],
      ["uniqueBuyers30d", st.unique_buyers_30d],
      ["top10SharePct", st.top_10_services_share_pct],
      ["top1SharePct", st.top_1_service_share_pct],
      ["top1TopBuyerSharePct", st.top_1_service_top_buyer_share_pct],
      ["coverageOfMeasuredFlowPct", st.coverage_of_measured_flow_pct],
    ]) {
      if (t.stats?.[key] !== expected) fail(`traction stats.${key} ${t.stats?.[key]} != R656 stats ${expected}`);
    }
    if (t.facilitator?.listVolumeUsd30d !== sd.facilitator_volume_usd_30d) {
      fail(`traction facilitator.listVolumeUsd30d ${t.facilitator?.listVolumeUsd30d} != R656 stats ${sd.facilitator_volume_usd_30d}`);
    }
  }
  const r656Recon = readJson(join(ROOT, "docs/research/r656-reconciliation-2026-12-20.json"), "R656 reconciliation artifact");
  if (r656Recon?.chainCheckTop10) {
    const chain = r656Recon.chainCheckTop10;
    if (t.topServices?.largest?.baseInflow30d !== chain["laso-finance"]?.base30d) {
      fail(`traction largest baseInflow30d ${t.topServices?.largest?.baseInflow30d} != R656 laso ${chain["laso-finance"]?.base30d}`);
    }
    if (t.topServices?.baseInflowOutlier?.baseInflow30d !== chain["bitrefill"]?.base30d) {
      fail(`traction outlier baseInflow30d ${t.topServices?.baseInflowOutlier?.baseInflow30d} != R656 bitrefill ${chain["bitrefill"]?.base30d}`);
    }
    if (!String(chain["ax1-console"]?.note ?? "").includes("79,253")) {
      fail("R656 ax1-console reconciliation note does not carry the census-scaled $79,253 comparison");
    }
  }
  const r656MdPath = join(
    ROOT,
    "docs/research/r656-x402-list-s-347-584-per-service-30-day-volume-is-facilitator-settled-usdc-across-base-solana-and-celo-only-35-is-base-only-and-the-top-service-laso-59-has-12-of-its-inflow-on-base-72-7-of-the-volume-sits-on-hosts-we-see-answer-402.md",
  );
  if (!existsSync(r656MdPath)) {
    fail("R656 findings file is missing");
  } else {
    const md = readFileSync(r656MdPath, "utf8");
    for (const phrase of ["2,114,080", "2,096,237", "398,646", "347,584"]) {
      if (!md.includes(phrase)) fail(`R656 findings file no longer carries ${JSON.stringify(phrase)}`);
    }
  }
  const hostSum = ["our402", "neverChecked", "non402", "notInCensus"].reduce(
    (acc, key) => acc + Number(t.hostClass?.[key]?.usd30d ?? 0),
    0,
  );
  if (Math.abs(hostSum - t.perService.sumUsd30d) > 1) {
    fail(`traction host classes sum to ${hostSum}, not the per-service sum ${t.perService.sumUsd30d}`);
  }
  for (const [key, expected] of [["our402", 72.7], ["neverChecked", 26.3], ["non402", 1]]) {
    if (t.hostClass?.[key]?.sharePct !== expected) {
      fail(`traction hostClass.${key}.sharePct ${t.hostClass?.[key]?.sharePct} != ${expected}`);
    }
  }
  if (Math.round(t.perService.sumUsd30d) !== 347584) fail(`traction per-service sum ${t.perService.sumUsd30d} != $347,584`);
  if (Math.round(t.stats.volumeUsd30d) !== 398646) fail(`traction stats dedup ${t.stats.volumeUsd30d} != $398,646`);
  if (t.byNetworkClass?.["Base-only"]?.sharePct !== 35) fail(`traction Base-only share ${t.byNetworkClass?.["Base-only"]?.sharePct} != 35.0%`);
  if (t.byNetworkClass?.["Base+Solana"]?.sharePct !== 64.7) fail(`traction Base+Solana share ${t.byNetworkClass?.["Base+Solana"]?.sharePct} != 64.7%`);
  if (t.topServices?.largest?.shareOfPerServicePct !== 59) fail(`traction largest share ${t.topServices?.largest?.shareOfPerServicePct} != 59.0%`);
  if (t.topServices?.largest?.baseShareOfListPct !== 12.2) fail(`traction largest Base share ${t.topServices?.largest?.baseShareOfListPct} != 12.2%`);
  if (t.topServices?.largest?.topBuyerSharePct !== 95.6) fail(`traction largest top-buyer share ${t.topServices?.largest?.topBuyerSharePct} != 95.6%`);
  if (t.topServices?.baseAgreement?.agreementPct !== 99.5) fail(`traction ax1 agreement ${t.topServices?.baseAgreement?.agreementPct} != 99.5%`);
  if (t.facilitator?.gapPct !== 0.8) fail(`traction facilitator gap ${t.facilitator?.gapPct} != 0.8%`);
  if (t.facilitator?.x402statsRawVolumeUsd30d !== 2114080) fail(`traction x402stats volume ${t.facilitator?.x402statsRawVolumeUsd30d} != 2,114,080`);
  if (t.stats?.coverageOfMeasuredFlowPct !== 16.7) fail(`traction listed coverage ${t.stats?.coverageOfMeasuredFlowPct} != 16.7%`);
}

// 6a-bis. The settlement share carries its denominator (#1571): a share is refused unless the
// denominator it belongs to is present and positive, and the two denominators are ~21% apart, so
// the same numerator is 15.1% of x402-list's own sum and 18.3% of x402stats' raw total.
if (!settlementInput) {
  fail("no dated settlement-share input in data/x402-list");
} else if (!generated?.settlement) {
  fail("generated summary has no settlement block for the dated settlement input");
} else {
  const s = generated.settlement;
  if (s.schema !== "paystage-x402-list-settlement/v1") fail(`generated settlement schema is ${String(s.schema)}`);
  if (s.at !== settlementInput.at) fail(`generated settlement at ${s.at} != input at ${settlementInput.at}`);
  if (!s.list || !s.x402stats) fail("generated settlement does not carry both denominators");
  else {
    if (!(s.list.denominatorUsd > 0)) fail("x402-list settlement share has no positive denominator");
    if (!(s.x402stats.denominatorUsd > 0)) fail("x402stats settlement share has no positive denominator");
    if (s.list.sharePct !== 15.1) fail(`x402-list settlement share ${s.list.sharePct} != 15.1%`);
    if (s.x402stats.sharePct !== 18.3) fail(`x402stats settlement share ${s.x402stats.sharePct} != 18.3%`);
    if (Math.round(s.list.denominatorUsd) !== 2562775) fail(`x402-list settlement denominator ${s.list.denominatorUsd} != ~$2,562,775`);
    if (s.x402stats.denominatorUsd !== 2114080) fail(`x402stats settlement denominator ${s.x402stats.denominatorUsd} != $2,114,080`);
    if (s.gapPct !== 21.2) fail(`settlement denominator gap ${s.gapPct} != 21.2%`);
    if (s.statsJson?.status !== 402 || s.statsJson?.error !== "metering_fee_required") {
      fail(`settlement stats JSON is not the metered 402 (status ${s.statsJson?.status}, error ${String(s.statsJson?.error)})`);
    }
    if (s.statsJson?.priceUsd !== 0.01) fail(`settlement stats JSON price ${s.statsJson?.priceUsd} != $0.01`);
    if (s.statsJson?.metered !== true) fail("settlement stats JSON is not marked metered");
  }
  // The guard itself: a share with no denominator is refused, not printed.
  try {
    normalizeSettlementShare({ numeratorUsd: 386979, sharePct: 15.1, denominatorUsd: null });
    fail("normalizeSettlementShare accepted a share with no denominator");
  } catch (error) {
    if (!(error instanceof MissingDenominatorError)) {
      fail(`a share with no denominator failed with ${error?.name ?? "an unnamed error"}, expected MissingDenominatorError`);
    }
  }
}

// 6b. Copy guards (#1691): the pages must present the directory as a second observation, never as
// independent verification or a confirmation, never the stale "1,811 measured" count, and never
// hard-code the agreement figures that the generated snapshot carries.
const COPY_FILES = [
  "apps/console/src/app/pricing/page.tsx",
  "apps/console/src/app/unclaimed/page.tsx",
  "apps/console/src/lib/x402-list.ts",
];
for (const rel of COPY_FILES) {
  const path = join(ROOT, rel);
  if (!existsSync(path)) {
    fail(`${rel} is missing`);
    continue;
  }
  const copy = readFileSync(path, "utf8");
  for (const problem of copyGuardProblems(copy, rel)) fail(problem);
}
const pricingPage = existsSync(join(ROOT, COPY_FILES[0])) ? readFileSync(join(ROOT, COPY_FILES[0]), "utf8") : "";
const x402ListLib = existsSync(join(ROOT, COPY_FILES[2])) ? readFileSync(join(ROOT, COPY_FILES[2]), "utf8") : "";
if (!/from\s+["']@\/lib\/x402-list["']/.test(pricingPage)) {
  fail("pricing page does not render the x402-list block from @/lib/x402-list");
}
for (const phrase of [
  "second observation, not independent verification",
  "envelope-shape",
  "body-only v1",
  "CC BY 4.0",
  "facilitator-settled",
  "never compare x402-list's traction with our base-usdc settlement count without the chain and attribution caveat",
]) {
  const haystack = `${pricingPage}\n${x402ListLib}`;
  if (!haystack.toLowerCase().includes(phrase.toLowerCase())) {
    fail(`x402-list block is missing the required phrase ${JSON.stringify(phrase)}`);
  }
}

// 7. The series line carries the same counts, attribution and status split.
if (existsSync(SERIES)) {
  try {
    const lines = readFileSync(SERIES, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
    const latest = lines.filter((line) => line.at === newestDay).at(-1);
    if (!latest) fail(`series has no line for ${newestDay}`);
    else if (derived) {
      const expectedLine = seriesLineFromSummary({ ...derived, snapshot: generated?.snapshot });
      if (canonical(latest) !== canonical(expectedLine)) fail("series line does not match the summary");
    }
    for (const line of lines) {
      if (line.schema !== SERIES_SCHEMA) fail(`series line ${line.at} schema is ${String(line.schema)}`);
      if (line.attribution !== X402_LIST_ATTRIBUTION) fail(`series line ${line.at} is missing the CC BY 4.0 attribution`);
      if (line.license !== X402_LIST_LICENSE) fail(`series line ${line.at} is missing CC-BY-4.0`);
    }
  } catch (error) {
    fail(`series is unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
} else {
  fail("apps/console/src/lib/x402-list.series.jsonl is missing");
}

// 8. The daily schedule exists and does not swallow a failed fetch.
if (!existsSync(WORKFLOW)) {
  fail(".github/workflows/x402-list-daily.yml is missing — the source is not fetched on a schedule");
} else {
  const workflow = readFileSync(WORKFLOW, "utf8");
  if (!/\bschedule:/.test(workflow) || !/\bcron:/.test(workflow)) fail("daily workflow has no schedule/cron");
  if (!/workflow_dispatch/.test(workflow)) fail("daily workflow has no workflow_dispatch");
  if (!/node\s+scripts\/capture-x402-list\.mjs/.test(workflow)) fail("daily workflow does not run scripts/capture-x402-list.mjs");
  if (/continue-on-error:\s*true/.test(workflow)) {
    fail("daily workflow has continue-on-error: true — an unreachable source must fail the run loudly");
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  console.error(`check-x402-list: ${problems.length} problem(s)`);
  process.exit(1);
}
const endpointCount = services.reduce((sum, row) => sum + (Number.isInteger(row.endpointCount) ? row.endpointCount : 0), 0);
console.log(
  `check-x402-list: ${newestDay} — ${snapshot.fetched} services, ${endpointCount} endpoints, ${snapshot.hosts.length} hosts ` +
    `(${snapshot.census.hostsOutsideCensus} outside the ${snapshot.census.hosts}-host census), ` +
    `status ${JSON.stringify(derived.counts.status)} carried as x402-list.com's own field, ` +
    `assessments ${JSON.stringify(derived.assessments.tractionStatuses)} traction / ${JSON.stringify(derived.assessments.complianceGrades)} compliance (source x402-list, read ${derived.assessments.readAt}), ` +
    `attribution "${snapshot.attribution}" · daily schedule present` +
    (generated?.agreement
      ? ` · agreement ${generated.agreement.at}: ${generated.agreement.buckets.our402Ready}/${generated.agreement.overlap} (${generated.agreement.agreeSharePct}%) on our 402 overlap, prices ${generated.agreement.priceAgreement.exact}/${generated.agreement.priceAgreement.sampled}, imports ${generated.counts.importSharePct}%`
      : " · agreement not measured"),
);
