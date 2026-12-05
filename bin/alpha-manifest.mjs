#!/usr/bin/env node
/**
 * `alpha-manifest` — score 150 public data sources on buyer value, history depth and first-record
 * effort (#685), and keep the whole thing checkable.
 *
 *   node bin/alpha-manifest.mjs --refresh            # probe the web, write docs/state/alpha-manifest.json
 *   node bin/alpha-manifest.mjs --refresh --limit 10 # a short run; the rest are emitted `unprobed`
 *   node bin/alpha-manifest.mjs --check              # offline: validate the committed manifest
 *
 * Population: 40 rows reused from `/work/ops/docs/state/goldmines.json` (read-only), 60 rows from a
 * fresh CKAN `package_search` over the same two catalogues, and the 50 curated first-party
 * registers/APIs in `scripts/lib/alpha-sources.mjs`. Every row records where it came from.
 *
 * One bounded GET per source page, one `robots.txt` per host, no key, no login, no captcha, no paid
 * API. A source that needs any of those is recorded as `no access route`; it is never worked
 * around. Resale is a status only when a sentence, its URL and the read date are stored.
 *
 * Exit 0 wrote/validated · 1 invalid · 2 usage · 3 the population could not reach 150 sources.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CURATED,
  CKAN_CATALOGUES,
  CKAN_THEMES,
  EFFORT_BASES,
  GRANT,
  HISTORY_BANDS,
  PROHIBITION,
  ageInDays,
  classifyLicenceSentence,
  effortEstimate,
  findCadence,
  findHistory,
  historyDepth,
  isPersonalData,
  licenceTokenFromSentence,
  matchLicence,
  parseRobots,
  publisherScope,
  rankScore,
  stratify,
} from "../scripts/lib/alpha-sources.mjs";
import { MINIMUMS, scoreCandidate } from "../scripts/lib/harvest-seeds.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/alpha-manifest.json");
const GOLDMINES = "/work/ops/docs/state/goldmines.json";
const CACHE = process.env.ALPHA_CACHE_DIR ?? "/tmp/alpha-manifest-cache-685";
const READ_AT = arg("read-at", new Date().toISOString().slice(0, 10));
const UA = "PayStage-Research/1.0 (+https://paystage.xyz; alpha manifest #685)";
const EXPECTED_ROWS = 150;
const CKAN_ROWS = 100;
const GOLDMINES_ROWS = 40;

/** Curated sources whose market is not one country. Everything else is national by default. */
const INTERNATIONAL_CURATED = new Set([
  "gleif-lei", "worldbank-wdi", "worms", "gbif", "musicbrainz", "wikidata", "wikipedia",
  "ourworldindata", "openalex", "crossref", "arxiv", "openfoodfacts", "huggingface",
  "npm-registry", "pypi", "github-api", "cratesio", "stackexchange", "nominatim",
  "ourairports", "openflights", "defillama", "coingecko", "binance", "frankfurter",
  "ecb-sdw", "epo-ops", "un-sanctions", "uk-sanctions", "ofac-sdn", "ipni", "vies-vat", "clinicaltrials", "pubmed", "datacite", "inaturalist",
]);

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

/* ── fetching, with a text cache so scoring can be iterated without re-probing ─ */

function cachePath(url) {
  return join(CACHE, createHash("sha256").update(url).digest("hex").slice(0, 24) + ".json");
}

async function fetchOnce(url, { method = "GET", accept = "text/html,application/json;q=0.9,*/*;q=0.8" } = {}) {
  mkdirSync(CACHE, { recursive: true });
  const file = cachePath(`${method} ${url}`);
  if (existsSync(file)) {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      /* fall through to a live fetch */
    }
  }
  const record = { url, method, status: null, contentType: null, lastModified: null, text: "", error: null, at: new Date().toISOString() };
  try {
    const response = await fetch(url, {
      method,
      redirect: "follow",
      headers: { "user-agent": UA, accept },
      signal: AbortSignal.timeout(20_000),
    });
    record.status = response.status;
    record.contentType = response.headers.get("content-type");
    record.lastModified = response.headers.get("last-modified");
    record.text = await response.text();
  } catch (error) {
    record.error = String(error?.message ?? error).slice(0, 200);
  }
  writeFileSync(file, JSON.stringify(record));
  return record;
}

function textOf(body) {
  return String(body ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#39;|&rsquo;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Bounded concurrency; 150 sources finish in a couple of minutes without hammering a host. */
async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        out[index] = await worker(items[index], index);
      }
    }),
  );
  return out;
}

/* ── population ─────────────────────────────────────────────────────────── */

function licenceSignal(sentence) {
  const token = licenceTokenFromSentence(sentence);
  return token ?? String(sentence ?? "");
}

function goldminesPopulation() {
  if (!existsSync(GOLDMINES)) return { rows: [], error: `missing ${GOLDMINES}` };
  let payload;
  try {
    payload = JSON.parse(readFileSync(GOLDMINES, "utf8"));
  } catch (error) {
    return { rows: [], error: `unreadable ${GOLDMINES}: ${String(error).slice(0, 120)}` };
  }
  const rows = (payload.all ?? []).map((row) => {
    const formats = row.score?.formats ?? [];
    const signals = { formats, ageDays: row.score?.ageDays ?? null, datastore: false, licence: row.licence ?? "" };
    const prescore = scoreCandidate(signals).total;
    return {
      id: `goldmines-${row.catalogue.replace(/^https?:\/\//, "").replace(/[^\w]+/g, "-")}-${row.id}`,
      name: row.title,
      what: `CKAN dataset from ${row.catalogue}${row.org ? ` published by ${row.org}` : ""}.`,
      org: row.org ?? row.id,
      population: {
        list: "goldmines CKAN scan (reused, read-only)",
        listUrl: "/work/ops/docs/state/goldmines.json",
        catalogue: row.catalogue,
        datasetUrl: row.url,
        datasetId: row.id,
        inGoldmines: true,
      },
      ckanUrl: row.url,
      catalogue: row.catalogue,
      formats,
      datastore: false,
      statedLicence: row.licence ?? "",
      ageDays: row.score?.ageDays ?? null,
      prescore,
      kind: "ckan",
    };
  });
  return { rows: stratify(rows, GOLDMINES_ROWS, 2), total: rows.length, error: null };
}

async function ckanDiscovery({ exclude = new Set() } = {}) {
  const rows = [];
  const errors = [];
  const searches = [];
  for (const catalogue of CKAN_CATALOGUES) {
    for (const theme of CKAN_THEMES) {
      const url = `${catalogue.base}/api/3/action/package_search?q=${encodeURIComponent(theme)}&rows=15`;
      searches.push(url);
      const record = await fetchOnce(url, { accept: "application/json" });
      if (record.status !== 200) {
        errors.push(`${url}: ${record.status ?? record.error}`);
        continue;
      }
      let payload;
      try {
        payload = JSON.parse(record.text);
      } catch {
        errors.push(`${url}: body was not JSON`);
        continue;
      }
      for (const dataset of payload?.result?.results ?? []) {
        const formats = [...new Set((dataset.resources ?? []).map((resource) => String(resource.format || "").toLowerCase()).filter(Boolean))];
        const datastore = (dataset.resources ?? []).some((resource) => resource.datastore_active === true);
        const ageDays = ageInDays(dataset.metadata_modified);
        const licenceText = dataset.licence_title || dataset.licence_id || dataset.license_title || "";
        const signals = { formats, ageDays, datastore, licence: licenceText };
        rows.push({
          id: `ckan-${catalogue.host.replace(/[^\w]+/g, "-")}-${dataset.name}`,
          name: dataset.title || dataset.name,
          what: String(dataset.notes ?? "").replace(/\s+/g, " ").slice(0, 240) || `CKAN dataset from ${catalogue.host}.`,
          org: dataset.organization?.title || dataset.organization?.name || dataset.name,
          population: {
            list: "CKAN package_search (fresh)",
            listUrl: url,
            catalogue: catalogue.base,
            datasetUrl: `${catalogue.base}/dataset/${dataset.name}`,
            datasetId: dataset.name,
            inGoldmines: false,
          },
          ckanUrl: `${catalogue.base}/dataset/${dataset.name}`,
          catalogue: catalogue.base,
          formats,
          datastore,
          statedLicence: licenceText,
          ageDays,
          prescore: scoreCandidate(signals).total,
          kind: "ckan",
        });
      }
    }
  }
  const unique = [...new Map(rows.map((row) => [row.population.datasetUrl, row])).values()].filter((row) => !exclude.has(row.population.datasetUrl));
  return { rows: stratify(unique, CKAN_ROWS - GOLDMINES_ROWS, 2), discovered: unique.length, searches, errors };
}

function curatedPopulation() {
  return CURATED.map((entry) => ({
    id: entry.id,
    name: entry.name,
    what: entry.what,
    org: entry.list,
    population: { list: entry.list, listUrl: entry.listUrl, datasetUrl: entry.accessUrl, inGoldmines: false },
    accessUrl: entry.accessUrl,
    formats: entry.formats,
    datastore: entry.datastore === true,
    statedLicence: "",
    ageDays: null,
    kind: "curated",
    curated: entry,
    prescore: scoreCandidate({ formats: entry.formats, ageDays: 0, datastore: entry.datastore, licence: "CC-BY" }).total,
  }));
}

/* ── one probe per source ───────────────────────────────────────────────── */

const robotsCache = new Map();

async function robotsFor(url) {
  const parsed = new URL(url);
  if (robotsCache.has(parsed.host)) return robotsCache.get(parsed.host);
  const robotsUrl = `${parsed.origin}/robots.txt`;
  const record = await fetchOnce(robotsUrl, { accept: "text/plain,*/*" });
  let result;
  if (record.status === 404 || record.status === 410) result = { checked: true, url: robotsUrl, status: "absent", rule: null, httpStatus: record.status };
  else if (record.status !== 200) result = { checked: true, url: robotsUrl, status: "unreadable", rule: null, httpStatus: record.status ?? null, error: record.error };
  else {
    const verdict = parseRobots(record.text, parsed.pathname || "/");
    result = { checked: true, url: robotsUrl, status: verdict.status, rule: verdict.rule, httpStatus: record.status };
  }
  robotsCache.set(parsed.host, result);
  return result;
}

/**
 * The licence line a CKAN dataset page prints, e.g. "License Creative Commons Attribution 4.0
 * International" (data.govt.nz) or "Licensed under: Creative Commons Attribution 4.0"
 * (data.gov.ie). The phrase must survive the "." in "4.0", so the stop is the next page label,
 * not a full stop.
 */
export function ckanLicenceSentence(text) {
  const match = /(Licen[cs]ed?\s*(?:under\s*)?:?\s*)(Creative Commons[^|]{0,80}|Open Government Licen[cs]e[^|]{0,40}|Other licensing[^|]{0,70})/i.exec(String(text ?? ""));
  if (!match) return null;
  const phrase = match[2]
    .replace(/\s{2,}.*$/, "")
    .replace(/\s+(?:Category|Dataset|Groups|Activity|Tags|Openness|Views|Resources|Formats|Published|Contact|Licence)\b.*$/i, "")
    .replace(/[\s.]+$/, "")
    .trim();
  return `${match[1].replace(/\s+/g, " ").trim()} ${phrase}`.replace(/\s+/g, " ").slice(0, 200);
}

/** The dataset's own description region, for the history sentence; empty when the page has none. */
export function ckanDescription(text) {
  const flat = String(text ?? "");
  const marker = /Dataset description\s+/i.exec(flat);
  if (marker) return flat.slice(marker.index + marker[0].length, marker.index + marker[0].length + 2200);
  const licence = ckanLicenceSentence(flat);
  if (licence) {
    const at = flat.indexOf(licence);
    return flat.slice(at + licence.length, at + licence.length + 1800);
  }
  return "";
}

function effortKindFor(candidate) {
  if (candidate.curated) return candidate.curated.kind;
  const formats = candidate.formats ?? [];
  const machine = formats.filter((format) => ["csv", "json", "xlsx", "xml", "geojson", "parquet", "ndjson"].includes(format));
  const geospatial = formats.some((format) => /arcgis|shapefile|wms|wfs|kml/.test(format));
  if (geospatial) return "geo-service";
  if (candidate.datastore && machine.length) return "api-single";
  if (machine.length) return "file";
  return "html";
}

async function probe(candidate, { readAt = READ_AT } = {}) {
  const accessUrl = candidate.curated?.accessUrl ?? candidate.ckanUrl ?? candidate.accessUrl;
  const robots = await robotsFor(accessUrl);
  const access = await fetchOnce(accessUrl);
  const base = {
    id: candidate.id,
    name: candidate.name,
    what: candidate.what,
    org: candidate.org ?? null,
    population: candidate.population,
    access: {
      url: accessUrl,
      method: "GET",
      status: access.status,
      contentType: access.contentType,
      reached: access.error ? `failed: ${access.error}` : `HTTP ${access.status} over plain HTTPS GET`,
      robotsStatus: robots.status,
      note: null,
    },
    robots,
    resale: { status: "unknown", sentence: null, sourceUrl: null, readAt: null, licence: null, kind: null, note: null },
    history: { stated: false, earliestYear: null, latestYear: null, years: null, asStated: null, sourceUrl: null, readAt: null, score: 0, band: "no history statement found" },
    effort: { hours: null, score: 0, basis: null, kind: null, reason: null },
    personalData: { present: false, matched: null },
    superseded: false,
    scope: candidate.curated ? (INTERNATIONAL_CURATED.has(candidate.curated.id) ? "international" : "national") : publisherScope(candidate.org),
    signals: { formats: [], ageDays: null, datastore: false, licence: "" },
    score: null,
    probe: { status: "unprobed", httpStatus: access.status ?? null, at: access.at ?? null, readAt },
  };

  if (candidate.curated) {
    const terms = await fetchOnce(candidate.curated.terms.url);
    const termsText = textOf(terms.text);
    const historyPage = candidate.curated.history.url === candidate.curated.terms.url ? termsText : textOf((await fetchOnce(candidate.curated.history.url)).text);
    const licence = matchLicence(termsText, {
      grant: candidate.curated.terms.grant ?? GRANT,
      prohibition: candidate.curated.terms.prohibition ?? null,
    });
    const keyGated = candidate.curated.requiresKey === true || access.status === 401 || access.status === 403;
    base.resale = {
      status: keyGated ? "unknown" : licence.status,
      sentence: keyGated ? null : licence.sentence,
      sourceUrl: keyGated ? null : licence.sentence ? candidate.curated.terms.url : null,
      readAt: keyGated ? null : licence.sentence ? readAt : null,
      licence: licence.sentence ? licenceTokenFromSentence(licence.sentence) : null,
      kind: licence.kind,
      note: candidate.curated.requiresKey
        ? `key-gated: the only route needs a key (probe ${access.status ?? access.error})`
        : licence.sentence
          ? null
          : `no decisive reuse sentence was found on ${candidate.curated.terms.url} (HTTP ${terms.status ?? terms.error})`,
    };
    const inName = findHistory(candidate.name);
    const found = inName.stated ? { ...inName, asStated: candidate.name } : findHistory([candidate.what, historyPage, termsText].join(" "));
    const cadence = findCadence([historyPage, termsText].join(" ")) ?? (access.lastModified ? { ageDays: ageInDays(access.lastModified), label: "last-modified", asStated: `Last-Modified: ${access.lastModified}` } : null);
    base.history = {
      ...found,
      years: found.stated ? found.earliestYear : null,
      sourceUrl: found.stated ? candidate.curated.history.url : null,
      readAt: found.stated ? readAt : null,
      ...historyDepth({ earliestYear: found.earliestYear, latestYear: found.latestYear }),
      asStated: found.asStated,
      cadence: cadence ?? null,
    };
    base.signals = {
      formats: candidate.curated.formats,
      ageDays: cadence?.ageDays ?? null,
      datastore: candidate.curated.datastore === true,
      licence: licenceSignal(base.resale.sentence ?? ""),
    };
    base.access.formats = candidate.curated.formats;
    base.access.datastore = candidate.curated.datastore === true;
    base.access.requiresKey = candidate.curated.requiresKey === true;
    base.access.requiresLogin = false;
    base.effort = {
      ...effortEstimate(candidate.curated.kind),
      reason:
        candidate.curated.kind === "key"
          ? "no first record without a key or contract, so no honest hour estimate"
          : `${EFFORT_BASES[candidate.curated.kind].basis}; the estimate is the access shape, not a stopwatch`,
    };
  } else {
    const page = textOf(access.text);
    const licenceSentence = ckanLicenceSentence(page);
    const classified = classifyLicenceSentence(licenceSentence);
    const stated = candidate.statedLicence || "";
    base.resale = {
      status: classified.status,
      sentence: classified.status === "unknown" ? null : licenceSentence,
      sourceUrl: classified.status === "unknown" ? null : accessUrl,
      readAt: classified.status === "unknown" ? null : readAt,
      licence: classified.token,
      kind: classified.status === "open" ? "grant" : classified.status === "restricted" ? "prohibition" : null,
      note:
        classified.status !== "unknown"
          ? null
          : stated
            ? `the catalogue metadata says "${stated}" but the dataset page printed no open-licence sentence this run`
            : "no licence statement on the dataset page",
    };
    const inName = findHistory(candidate.name);
    const found = inName.stated ? { ...inName, asStated: candidate.name } : findHistory(`${candidate.what} ${ckanDescription(page)}`);
    base.history = {
      ...found,
      sourceUrl: found.stated ? accessUrl : null,
      readAt: found.stated ? readAt : null,
      ...historyDepth({ earliestYear: found.earliestYear, latestYear: found.latestYear }),
      asStated: found.asStated,
      cadence: null,
    };
    base.signals = {
      formats: candidate.formats,
      ageDays: candidate.ageDays,
      datastore: candidate.datastore === true,
      licence: licenceSignal(base.resale.sentence ?? stated),
    };
    base.access.formats = candidate.formats;
    base.access.datastore = candidate.datastore === true;
    base.access.requiresKey = false;
    base.access.requiresLogin = false;
    const kind = effortKindFor(candidate);
    base.effort = {
      ...effortEstimate(kind),
      reason: `${EFFORT_BASES[kind].basis}; formats: ${(candidate.formats ?? []).join(", ") || "none stated"}`,
    };
  }

  const personal = isPersonalData(`${candidate.name} ${candidate.what}`);
  base.personalData = personal;
  // A dataset its own publisher has withdrawn cannot be a product: the catalogue says so.
  base.superseded = /\b(?:superseded|deprecated|withdrawn|no longer (?:maintained|updated|available))\b/i.test(`${candidate.name} ${candidate.what}`);

  const four = scoreCandidate(base.signals);
  const historyScore = base.history.score ?? 0;
  const effortScore = base.effort.score ?? 0;
  base.score = {
    buyerValue: { ...four },
    history: historyScore,
    effort: effortScore,
    historyBand: base.history.band ?? null,
    rank: rankScore({ buyerValue: four.total, history: historyScore, effort: effortScore }),
    formula: "10 * buyerValue + history + effort",
  };

  base.obstacle = obstacleFor(base);
  base.probe = {
    status: access.status && access.status >= 200 && access.status < 400 ? "ok" : access.status ? "partial" : "error",
    httpStatus: access.status ?? null,
    at: access.at ?? null,
    readAt,
    error: access.error ?? null,
  };
  base.fetchedAt = access.at ?? null;
  return base;
}

function obstacleFor(row) {
  const obstacles = [];
  if (row.robots.status === "disallowed") obstacles.push(`robots.txt disallows ${row.robots.rule}`);
  if (row.robots.status === "unreadable") obstacles.push(`robots.txt unreadable (HTTP ${row.robots.httpStatus})`);
  if (row.access.requiresKey) obstacles.push("API key required; not attempted");
  if (row.probe.status === "error") obstacles.push(`access probe failed: ${row.probe.error ?? "no response"}`);
  else if (row.probe.status === "partial") obstacles.push(`access returned HTTP ${row.probe.httpStatus}`);
  if (row.resale.status === "unknown") obstacles.push(row.resale.note ?? "reuse terms not established");
  if (row.resale.status === "restricted") obstacles.push("resale restricted by the source's own terms");
  if (row.personalData.present) obstacles.push(`personal data: "${row.personalData.matched}"`);
  return obstacles.length ? obstacles.join("; ") : "none found";
}

/* ── assembly and validation ────────────────────────────────────────────── */

export function buildManifest({ rows, population, generatedAt, readAt, limit = null }) {
  const ranked = [...rows].sort((a, b) => b.score.rank - a.score.rank || b.score.buyerValue.total - a.score.buyerValue.total || String(a.id).localeCompare(String(b.id)));
  const eligible = ranked.filter(
    (row) =>
      row.probe.status === "ok" &&
      row.resale.status !== "unknown" &&
      !row.personalData.present &&
      Number.isFinite(row.effort.hours) &&
      row.superseded !== true &&
      row.scope !== "sub-national",
  );
  // One row per publisher in the top ten: two views of the same register are one product.
  const seenOrgs = new Set();
  const topTen = [];
  for (const row of eligible) {
    const publisher = row.org ?? row.id;
    if (seenOrgs.has(publisher)) continue;
    seenOrgs.add(publisher);
    topTen.push(row.id);
    if (topTen.length === 10) break;
  }
  return {
    schemaVersion: 1,
    note: "Scored public data sources for #685. A source is described as publicly redistributable only when the reuse sentence, its URL and the read date are all stored. Unknown resale, unknown history and a key-gated route are first-class answers, never filled in.",
    generatedAt,
    readAt,
    method:
      "one bounded HTTPS GET per source page (20 s timeout, identifying UA, no key/login/captcha) plus robots.txt per host; licence and history sentences extracted verbatim from the fetched text; four buyer-value axes recomputed with harvest-seeds scoreCandidate(); history and effort scored from the bands below",
    rubric: {
      buyerValue: {
        source: "scripts/lib/harvest-seeds.mjs scoreCandidate() — reused verbatim",
        axes: ["usefulness (machine formats, 0-3)", "freshness (age in days, 0-3)", "cost (datastore/API present, 0-3)", "licence (open licence text, 0-3)"],
        total: "0-12",
        note: "the same four axes and thresholds the seed queue and goldmines scan already publish; a buyer here is a person or a client, not a wallet — R81 (2026-12-03) found ax1's payers were single-purpose, pre-funded wallets, so a count of wallets is not a count of buyers and this manifest publishes neither",
      },
      history: { bands: HISTORY_BANDS, unknown: "no statement found on the pages read scores 0 and is never guessed" },
      effort: { bands: "3 = <=1 h, 2 = 1-3 h, 1 = 3-8 h, 0 = >8 h or no route", bases: EFFORT_BASES },
      combination: {
        formula: "10 * buyerValue + history + effort",
        max: 162,
        bound: "the best possible new-axis contribution (6) is less than one buyer-value step (12), so the new axes can never overturn a one-point buyer-value gap; they reorder rows inside a tier only",
        label: "rankScore",
      },
      resale: {
        vocabulary: ["open", "restricted", "unknown"],
        rules: [
          "a prohibition wins over a grant (harvest-seeds classifyResale)",
          "open or restricted requires the verbatim sentence, its URL and the read date",
          "no reuse sentence is unknown, and unknown is a complete answer",
          "a licence title counts only when it is the source's own printed licence statement",
        ],
      },
      personalData: "a register of identifiable individuals is excluded from the top ten and marked `personal data`",
      topTen: {
        rule: "highest rankScore among rows whose probe was ok, whose resale is not unknown, whose effort is estimated, which are not personal data, and whose publisher is national or international rather than a single local authority; one row per publisher. History depth is scored in the rank and written up for each of the ten, including when the source states none",
        scope: "publisherScope() reads the catalogue's organisation field; a local authority is sub-national and a national agency or international body is not",
        why: "the four axes price how wrappable a source is, not how many buyers it has; a buyer here means a person or a client, never a payer wallet, and no row carries a wallet count (R81, 2026-12-03 on-chain trace); the scope rule keeps a one-council dataset from displacing a national register, and it is mechanical so two runs agree",
        superseded: "a row whose own title or description says superseded/deprecated/withdrawn is excluded from the top ten: a withdrawn dataset cannot be a product",
        residualRisk: "a national dataset published by a local authority is labelled sub-national and cannot enter the top ten",
      },
    },
    population: {
      target: EXPECTED_ROWS,
      built: rows.length,
      sources: population,
      minimums: MINIMUMS,
    },
    topTen,
    summary: {
      rows: rows.length,
      probed: rows.filter((row) => row.probe.status === "ok" || row.probe.status === "partial").length,
      unprobed: rows.filter((row) => row.probe.status === "unprobed").length,
      errors: rows.filter((row) => row.probe.status === "error").length,
      resale: {
        open: rows.filter((row) => row.resale.status === "open").length,
        restricted: rows.filter((row) => row.resale.status === "restricted").length,
        unknown: rows.filter((row) => row.resale.status === "unknown").length,
      },
      historyStated: rows.filter((row) => row.history.stated).length,
      effortEstimated: rows.filter((row) => Number.isFinite(row.effort.hours)).length,
      personalData: rows.filter((row) => row.personalData.present).length,
      superseded: rows.filter((row) => row.superseded === true).length,
      robotsDisallowed: rows.filter((row) => row.robots.status === "disallowed").length,
      scope: {
        national: rows.filter((row) => row.scope === "national").length,
        international: rows.filter((row) => row.scope === "international").length,
        subNational: rows.filter((row) => row.scope === "sub-national").length,
      },
      limit,
    },
    rows: ranked,
  };
}

/** Every rule the row names, checked against the stored bytes. Offline. */
export function check(payload) {
  const problems = [];
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  if (payload?.schemaVersion !== 1) problems.push("schemaVersion must be 1");
  if (rows.length !== EXPECTED_ROWS) problems.push(`expected ${EXPECTED_ROWS} rows, found ${rows.length}`);
  const ids = new Set();
  for (const row of rows) {
    if (!row?.id) problems.push("a row has no id");
    else if (ids.has(row.id)) problems.push(`${row.id}: duplicate id`);
    else ids.add(row.id);
    if (!row.access?.url || !/^https?:\/\//.test(row.access.url)) problems.push(`${row.id}: no access route url`);
    if (!row.robots?.checked) problems.push(`${row.id}: robots.txt was not probed`);
    if (!["open", "restricted", "unknown"].includes(row.resale?.status)) problems.push(`${row.id}: resale status ${row.resale?.status} is not open/restricted/unknown`);
    if (row.resale?.status === "public") problems.push(`${row.id}: "public" is not a resale status`);
    if (["open", "restricted"].includes(row.resale?.status)) {
      if (!row.resale.sentence || row.resale.sentence.length < 20) problems.push(`${row.id}: resale ${row.resale.status} without a quoted sentence`);
      if (!row.resale.sourceUrl) problems.push(`${row.id}: resale ${row.resale.status} without a source URL`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.resale.readAt ?? ""))) problems.push(`${row.id}: resale ${row.resale.status} without a read date`);
      if (row.resale.status === "open" && !GRANT.test(String(row.resale.sentence ?? ""))) problems.push(`${row.id}: open resale sentence carries no grant language`);
      if (row.resale.status === "restricted" && !PROHIBITION.test(String(row.resale.sentence ?? ""))) problems.push(`${row.id}: restricted resale sentence carries no prohibition language`);
    }
    if (row.resale?.status === "unknown" && row.resale.sentence) problems.push(`${row.id}: unknown resale must not carry a sentence`);
    if (typeof row.history?.stated !== "boolean") problems.push(`${row.id}: history.stated missing`);
    if (row.history?.stated) {
      if (!Number.isFinite(row.history.earliestYear)) problems.push(`${row.id}: history stated without an earliest year`);
      if (!row.history.asStated) problems.push(`${row.id}: history stated without the source sentence`);
      if (!row.history.sourceUrl || !/^\d{4}-\d{2}-\d{2}$/.test(String(row.history.readAt ?? ""))) problems.push(`${row.id}: history stated without url/read date`);
      if (![0, 1, 2, 3].includes(row.history.score)) problems.push(`${row.id}: history score out of range`);
    } else if (row.history?.score !== 0) problems.push(`${row.id}: unstated history must score 0`);
    if (!Number.isFinite(row.effort?.score) || ![0, 1, 2, 3].includes(row.effort.score)) problems.push(`${row.id}: effort score missing`);
    if (!row.effort?.basis) problems.push(`${row.id}: effort has no basis`);
    if (row.effort.score > 0 && !Number.isFinite(row.effort.hours)) problems.push(`${row.id}: scored effort without an hour estimate`);
    if (!["ok", "partial", "error", "unprobed"].includes(row.probe?.status)) problems.push(`${row.id}: probe status missing`);
    if (row.probe?.status !== "unprobed") {
      if (!row.score?.buyerValue || !Number.isFinite(row.score.buyerValue.total)) problems.push(`${row.id}: buyer value missing`);
    }
    // The four axes are recomputed from the stored signals, so a hand-edited score is red.
    if (row.signals) {
      const four = scoreCandidate(row.signals);
      if (row.score?.buyerValue?.total !== four.total) problems.push(`${row.id}: buyer value ${row.score?.buyerValue?.total} does not match its signals (${four.total})`);
      const rank = rankScore({ buyerValue: four.total, history: row.history?.score ?? 0, effort: row.effort?.score ?? 0 });
      if (row.score?.rank !== rank) problems.push(`${row.id}: rank ${row.score?.rank} does not match the formula (${rank})`);
    }
  }
  const topTen = Array.isArray(payload?.topTen) ? payload.topTen : [];
  if (topTen.length !== 10) problems.push(`top ten holds ${topTen.length} rows`);
  for (const id of topTen) {
    const row = rows.find((entry) => entry.id === id);
    if (!row) problems.push(`top ten names ${id}, which is not a row`);
    else {
      if (row.probe.status !== "ok") problems.push(`${id}: in the top ten but the probe was not ok`);
      if (row.resale.status === "unknown") problems.push(`${id}: in the top ten with unknown resale`);
      if (row.personalData.present) problems.push(`${id}: personal data in the top ten`);
      if (!["national", "international"].includes(row.scope)) problems.push(`${id}: sub-national source in the top ten`);
      if (row.superseded === true) problems.push(`${id}: superseded source in the top ten`);
      if (!row.history.stated && row.history.score !== 0) problems.push(`${id}: unstated history must score 0`);
    }
  }
  if (payload?.summary && payload.summary.rows !== rows.length) problems.push("summary row count disagrees with rows");
  return problems;
}

/* ── main ───────────────────────────────────────────────────────────────── */

async function main() {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error(`alpha-manifest: ${OUT} is missing; run --refresh`);
      process.exit(2);
    }
    let payload;
    try {
      payload = JSON.parse(readFileSync(OUT, "utf8"));
    } catch (error) {
      console.error(`alpha-manifest: ${OUT} is not JSON (${String(error).slice(0, 120)})`);
      process.exit(2);
    }
    const problems = check(payload);
    if (problems.length) {
      console.error(`alpha-manifest: ${problems.length} problem(s)`);
      for (const problem of problems.slice(0, 25)) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(`alpha-manifest: ${payload.rows.length} rows valid, top ten ${payload.topTen.join(", ")}`);
    return;
  }
  if (!process.argv.includes("--refresh")) {
    console.error("alpha-manifest: nothing to do. Use --refresh to probe, or --check to validate.");
    process.exit(2);
  }

  const limit = arg("limit", null) === null ? null : Number(arg("limit"));
  const generatedAt = new Date().toISOString();
  const goldmines = goldminesPopulation();
  const discovery = await ckanDiscovery({ exclude: new Set(goldmines.rows.map((row) => row.population.datasetUrl)) });
  const curated = curatedPopulation();
  // One row per dataset: the fresh CKAN list and goldmines overlap, and the same dataset must not
  // be scored twice just because two lists named it.
  const candidates = [...new Map([...goldmines.rows, ...discovery.rows, ...curated].map((row) => [row.population.datasetUrl, row])).values()];
  const population = {
    goldmines: { used: goldmines.rows.length, available: goldmines.total ?? null, error: goldmines.error },
    ckan: { used: discovery.rows.length, discovered: discovery.discovered, searches: discovery.searches.length, errors: discovery.errors.slice(0, 10) },
    curated: { used: curated.length, list: "scripts/lib/alpha-sources.mjs" },
    built: candidates.length,
  };
  if (candidates.length < EXPECTED_ROWS) {
    console.error(`alpha-manifest: population reached ${candidates.length} of ${EXPECTED_ROWS}; not writing a short manifest`);
    writeFileSync(join(ROOT, "docs/state/alpha-manifest.population.json"), JSON.stringify({ generatedAt, population }, null, 1));
    process.exit(3);
  }
  const chosen = candidates.slice(0, EXPECTED_ROWS);
  const selected = limit ? chosen.slice(0, limit) : chosen;
  const unprobed = chosen.slice(selected.length);

  const probed = await mapLimit(selected, 6, async (candidate) => {
    try {
      return await probe(candidate, { readAt: READ_AT });
    } catch (error) {
      return {
        ...candidate,
        resale: { status: "unknown", sentence: null, sourceUrl: null, readAt: null },
        history: { stated: false, earliestYear: null, score: 0, band: "probe failed" },
        effort: { hours: null, score: 0, basis: "probe failed", kind: null },
        personalData: { present: false, matched: null },
        score: { buyerValue: { total: 0 }, history: 0, effort: 0, rank: 0 },
        robots: { checked: true, status: "unreadable", url: null, rule: null },
        access: { url: candidate.population?.datasetUrl ?? "", status: null },
        probe: { status: "error", httpStatus: null, error: String(error).slice(0, 200) },
        obstacle: `probe threw: ${String(error).slice(0, 120)}`,
      };
    }
  });

  // A limited run still writes 150 rows: the untouched candidates keep `unprobed` and no fields.
  const placeholders = unprobed.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    what: candidate.what,
    org: candidate.org ?? null,
    population: candidate.population,
    access: { url: candidate.population?.datasetUrl ?? "", method: "GET", status: null, reached: null, formats: [] },
    robots: { checked: false, url: null, status: "unreadable", rule: null },
    resale: { status: "unknown", sentence: null, sourceUrl: null, readAt: null },
    history: { stated: false, earliestYear: null, latestYear: null, years: null, asStated: null, score: 0, band: "unprobed" },
    effort: { hours: null, score: 0, basis: "unprobed", kind: null },
    personalData: { present: false, matched: null },
    superseded: false,
    scope: candidate.curated ? (INTERNATIONAL_CURATED.has(candidate.curated.id) ? "international" : "national") : publisherScope(candidate.org),
    signals: {},
    score: { buyerValue: { total: 0 }, history: 0, effort: 0, rank: 0 },
    obstacle: "unprobed: the run ended before this source was reached",
    probe: { status: "unprobed", httpStatus: null, at: null, readAt: READ_AT },
  }));

  const manifest = buildManifest({
    rows: [...probed, ...placeholders],
    population,
    generatedAt,
    readAt: READ_AT,
    limit,
  });
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(manifest, null, 1) + "\n");
  const problems = check(manifest);
  console.log(
    `alpha-manifest: ${manifest.summary.probed} probed, ${manifest.summary.unprobed} unprobed, ` +
      `${manifest.summary.resale.open} open / ${manifest.summary.resale.restricted} restricted / ${manifest.summary.resale.unknown} unknown, ` +
      `${manifest.summary.historyStated} with stated history`,
  );
  if (problems.length) {
    console.error(`alpha-manifest: ${problems.length} problem(s) in the manifest just written`);
    for (const problem of problems.slice(0, 25)) console.error(`  - ${problem}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
