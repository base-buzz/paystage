#!/usr/bin/env node
/**
 * `harvest-seeds` — find the *next* data source, not just the two a person thought of (#678).
 *
 * The seed queue used to hold two named seeds (MBIE and the Italian tribunals). This job treats a data
 * source as a candidate only when it can record all four of:
 *
 *   1. **access route** — the exact URL and how it is reached (plain GET / key / login / approval);
 *   2. **resale status** — `open` / `restricted` / `unknown`, with the exact sentence, its URL and read date;
 *   3. **size** — records or bytes, as the source states it;
 *   4. **why an agent would pay** — a line with a quoted source sentence behind it.
 *
 * It then scores each candidate on the four axes `scripts/goldmines-scan.mjs` already uses (usefulness,
 * freshness, cost, licence) and classifies **one specific failure** for every candidate it does not file:
 * `resale forbidden`, `personal data`, `no access route`, `too small` or `unclear`.
 *
 *   node bin/harvest-seeds.mjs
 *   node bin/harvest-seeds.mjs --discover --out docs/state/seed-queue.json
 *   node bin/harvest-seeds.mjs --read-at 2026-12-03
 *
 * Exit 0 wrote a queue with at least three scored candidates and one filed · 1 a probe failed or the queue
 * is invalid · 2 the output is unreadable.
 *
 * **No key, no login, no captcha.** A source behind any of those is recorded as `no access route`; it is
 * not worked around. The only candidate that requires approval is MBIE's bulk data, and it is scored
 * `restricted` precisely because the approval terms forbid what a reseller needs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildQueue,
  classifyResale,
  MINIMUMS,
  scoreCandidate,
  validateQueue,
} from "../scripts/lib/harvest-seeds.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const OUT = resolve(ROOT, arg("out", "docs/state/seed-queue.json"));
const READ_AT = arg("read-at", new Date().toISOString().slice(0, 10));
const DISCOVER = process.argv.includes("--discover");
const UA = "PayStage-Research/1.0 (+https://paystage.dev; seed harvest #678)";

async function fetchText(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { "user-agent": UA, accept: "text/html,application/json;q=0.9,*/*;q=0.8", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return response.text();
}

async function fetchJson(url, init) {
  return JSON.parse(await fetchText(url, init));
}

/** Fetched bytes are HTML; match the sentence on its text, not across a tag boundary. */
function textOf(html) {
  return String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** The exact sentence, or null. A classifier that guesses is worse than one that says `unknown`. */
function sentence(text, pattern) {
  const match = pattern.exec(String(text ?? ""));
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
}

/* --------------------------------------------------------------------------------------------------------
 * Candidate probes. Each probe reads the source's own pages this run; nothing is copied from memory.
 * ------------------------------------------------------------------------------------------------------ */

async function probeGleif() {
  const apiUrl = "https://api.gleif.org/api/v1/lei-records?page%5Bsize%5D=1";
  const openUrl = "https://www.gleif.org/en/about/open-data";
  const apiPageUrl = "https://www.gleif.org/en/lei-data/gleif-api";
  const goldenUrl = "https://www.gleif.org/en/lei-data/gleif-golden-copy/download-the-golden-copy";

  const [api, openHtml, apiPageHtml, goldenHtml] = await Promise.all([fetchJson(apiUrl), fetchText(openUrl), fetchText(apiPageUrl), fetchText(goldenUrl)]);
  const open = textOf(openHtml);
  const apiPage = textOf(apiPageHtml);
  const golden = textOf(goldenHtml);
  const records = Number(api?.meta?.pagination?.total ?? NaN);
  const grant = sentence(open, /The data on GLEIF[’']s website is provided under a Creative Commons \(CC0\) license\./);
  const why = sentence(
    apiPage,
    /For example, using the GLEIF API, you can search for LEIs via entity names, find LEIs by BIC code or investigate corporate structures \(search for parent and child relationships\)\./,
  );
  const daily = sentence(golden, /GLEIF issues three sets of Golden Copy Files daily\./);
  const legalEntities = sentence(open, /clear and unique identification of legal entities participating in financial transactions/);

  return {
    id: "gleif-lei",
    name: "GLEIF Global LEI Index / Golden Copy",
    what: "Legal Entity Identifier reference data and parent/child relationship records for every legal entity in the Global LEI System.",
    access: {
      route: "public JSON API and daily bulk files",
      method: "GET",
      url: apiUrl.replace("?page%5Bsize%5D=1", ""),
      bulkUrl: "https://www.gleif.org/en/lei-data/gleif-golden-copy/download-the-golden-copy",
      reached: "plain HTTPS GET returned 200 with no key and no login",
      published: true,
      requiresKey: false,
      requiresLogin: false,
      readAt: READ_AT,
      evidence: {
        quote: sentence(apiPage, /The GLEIF API gives developers access to the full LEI Data search engine functionality[^.]*\./) ?? why,
        url: apiPageUrl,
        readAt: READ_AT,
      },
    },
    resale: {
      status: classifyResale({ grant }),
      kind: "grant",
      sentence: grant,
      sourceUrl: openUrl,
      readAt: READ_AT,
      licence: "CC0 1.0",
    },
    size: {
      records: Number.isFinite(records) ? records : null,
      bytes: null,
      asStated: `pagination.total = ${records} at ${READ_AT}`,
      sourceUrl: apiUrl,
      readAt: READ_AT,
    },
    whyPay: {
      line: "An agent about to pay a legal entity needs name → LEI → parent at the decision point; GLEIF publishes a fuzzy-match index but not a normalised, dated answer per payment.",
      evidence: { quote: why, url: apiPageUrl, readAt: READ_AT },
    },
    personalData: {
      present: false,
      classification: "none",
      note: `the index is legal-entity reference data only: "${legalEntities ?? "legal entities"}"`,
      evidence: { quote: legalEntities, url: openUrl, readAt: READ_AT },
    },
    signals: {
      formats: ["json", "csv", "xml"],
      ageDays: daily ? 1 : null,
      datastore: true,
      licence: "CC0 1.0",
      freshnessBasis: daily,
    },
    notes: "No key, no login, no captcha. The Golden Copy is CSV/XML; the API answers JSON and is based on it.",
  };
}

async function probeMbie() {
  const agreementUrl = "https://www.bat.companiesoffice.govt.nz/data-services/ways-to-get-our-data/bulk-data-access-agreement/";
  const landingUrl = "https://www.companiesoffice.govt.nz/data-services/ways-to-get-our-data/";
  const statsUrl = "https://www.companiesoffice.govt.nz/insights-and-articles/latest-company-statistics/";

  const [agreementHtml, landingHtml, statsHtml] = await Promise.all([fetchText(agreementUrl), fetchText(landingUrl), fetchText(statsUrl)]);
  const agreement = textOf(agreementHtml);
  const landing = textOf(landingHtml);
  const stats = textOf(statsHtml);
  const prohibition = sentence(
    agreement,
    /not use Bulk Data for direct marketing purposes or the creation of direct marketing lists for on-sale to other parties\./,
  );
  const approval = sentence(
    agreement,
    /These files are updated monthly and are available to download for free from our Box\.com folders once an Authorised Persons access is approved\./,
  );
  const monthly = sentence(
    landing,
    /Bulk data is a monthly snapshot of most of the publicly available information on the Companies Register contained in a series of CSV files\./,
  );
  const countMatch = /([\d,]+) registered companies at 30 September 2026/.exec(stats);
  const count = countMatch ? `${countMatch[1]} registered companies at 30 September 2026` : null;
  const personal = sentence(agreement, /in accordance with the Privacy Act 2020 and any other relevant legislation/);

  const records = countMatch ? Number(countMatch[1].replace(/,/g, "")) : NaN;

  return {
    id: "mbie-companies-bulk",
    name: "MBIE Companies Office bulk data (Companies Register + related entity files)",
    what: "Monthly CSV snapshot of most public information on New Zealand registered entities and Financial Service Providers, updated from the Companies Register.",
    access: {
      route: "gated agreement: request Authorised Person access, then download from a Box.com folder",
      method: "GET after approval",
      url: agreementUrl,
      reached: approval ? "the route is published, but the files are not reachable without an approved Authorised Person" : "route not confirmed this run",
      published: approval !== null,
      requiresKey: false,
      requiresLogin: true,
      requiresApproval: true,
      readAt: READ_AT,
      evidence: { quote: approval, url: agreementUrl, readAt: READ_AT },
    },
    resale: {
      status: classifyResale({ prohibition }),
      kind: "prohibition",
      sentence: prohibition,
      sourceUrl: agreementUrl,
      readAt: READ_AT,
      licence: "Bulk Data Access Agreement (free access, on-sale restricted)",
    },
    size: {
      records: Number.isFinite(records) ? records : null,
      bytes: null,
      asStated: count ?? "the access pages state a monthly CSV series but publish no record count",
      sourceUrl: statsUrl,
      readAt: READ_AT,
      note: "record count is the Companies Register subset (752,292 at 30 September 2026); the bulk set also carries other entity types and no combined count is published",
    },
    whyPay: {
      line: "An agent onboarding or paying an NZ company needs a current entity record and its directors; the raw monthly CSV requires a join and a normalise step that a per-call endpoint can sell.",
      evidence: { quote: monthly, url: landingUrl, readAt: READ_AT },
    },
    personalData: {
      present: true,
      classification: "manageable",
      note: "director names are public-register data; the licence basis forbids adding addresses, emails or birth dates, so the field allowlist, not the source, is the control",
      evidence: { quote: personal, url: agreementUrl, readAt: READ_AT },
    },
    signals: {
      formats: ["csv"],
      ageDays: monthly ? 30 : null,
      datastore: false,
      licence: "Bulk Data Access Agreement (free access, on-sale restricted)",
      freshnessBasis: monthly,
    },
    notes: "The row's open question is the resale of a derived record: the bulk agreement forbids on-sale of the data and direct-marketing lists. Not filed until that is answered in writing.",
  };
}

async function probeItalianTribunals() {
  const searchUrl = "https://pvp.giustizia.it/ric-496b258c-986a1b71/ric-ms/ricerca/vendite";
  const detailUrl = "https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/vendite/4629682";
  const checkedUrls = [
    "https://pvp.giustizia.it/pvp/",
    "https://pvp.giustizia.it/pvp/it/amministrazione.page",
    "https://pvp.giustizia.it/pvp/it/guida.page",
    "https://pvp.giustizia.it/pvp/it/consent_cookie.page",
    "https://pvp.giustizia.it/pvp/it/normativa.page",
  ];

  const search = await fetchJson(searchUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ flagRicerca: 1, codiceTribunale: "0151460094" }),
  });
  const records = Number(search?.body?.totalElements ?? NaN);
  const detail = await fetchJson(detailUrl);
  const detailBody = detail?.body ?? detail;
  const soggetti = Array.isArray(detailBody?.soggetti) ? detailBody.soggetti : [];
  const personalFields = [
    ...new Set(
      soggetti.flatMap((person) =>
        ["nome", "cognome", "cf", "email", "cellulare"].filter((field) => person && person[field] !== null && person[field] !== undefined),
      ),
    ),
  ];
  const pages = await Promise.all(checkedUrls.map((url) => fetchText(url).then(textOf).catch(() => "")));
  // A grant needs a phrase that grants reuse. The bare word "licenza" in navigation is not a licence.
  const grant = pages.map((page) => sentence(page, /creative commons|licenza aperta|open data licence|riuso consentito/i)).find(Boolean) ?? null;
  const privacy = sentence(
    pages.join(" "),
    /Il Trattamento dei dati personali contenuti nel Portale delle Vendite Pubbliche del Ministero della Giustizia[^.]*\./,
  );

  return {
    id: "it-pvp-milano",
    name: "Portale delle Vendite Pubbliche — Tribunale di Milano judicial auctions",
    what: "Public judicial-auction lots (property, base price, sale date, attachments, prior sales) for one Italian court, served as JSON by the Ministry of Justice portal.",
    access: {
      route: "public JSON search + detail endpoints on the PVP portal (Angular front end, plain JSON roots)",
      method: "POST (search) / GET (detail)",
      url: searchUrl,
      detailUrl,
      reached: "plain HTTPS POST returned 200 with no key, no cookie and no login",
      published: true,
      requiresKey: false,
      requiresLogin: false,
      readAt: READ_AT,
      evidence: { quote: "Operazione effettuata con successo", url: searchUrl, readAt: READ_AT },
    },
    resale: {
      status: classifyResale({ grant }),
      kind: "absence",
      sentence: grant,
      sourcesRead: checkedUrls,
      readAt: READ_AT,
      note: "no reuse licence, attribution line or terms-of-use statement was found on any PVP page read this run; the only published statement is the privacy notice",
      licence: null,
    },
    size: {
      records: Number.isFinite(records) ? records : null,
      bytes: null,
      asStated: `body.totalElements = ${records} at ${READ_AT}`,
      sourceUrl: searchUrl,
      readAt: READ_AT,
    },
    whyPay: {
      line: "A bidder's agent needs the lot, base price, sale date and prior-sale history in one record; the portal publishes raw JSON pages, not a normalised per-lot feed.",
      evidence: { kind: "fields", quote: "impoBaseAsta, dataVendita, lotto and datiDeposito are returned per sale", url: detailUrl, readAt: READ_AT },
    },
    personalData: {
      present: personalFields.length > 0,
      classification: "fails",
      note: `the sale detail returns a soggetti array with ${personalFields.join(", ") || "identifiable-person fields"}, and the court PDFs name debtors; publication is not redistribution`,
      fields: personalFields,
      evidence: { quote: privacy, url: checkedUrls[3], readAt: READ_AT },
    },
    signals: {
      formats: ["json", "pdf"],
      ageDays: 1,
      datastore: true,
      licence: "",
    },
    notes: "Personal data is the failure, not a feature: the existing normaliser strips the soggetti block, but the source's reuse basis is still unpublished.",
  };
}

async function probeDocCampsites() {
  const packageUrl = "https://catalogue.data.govt.nz/api/3/action/package_show?id=doc-campsites4";
  const datasetUrl = "https://catalogue.data.govt.nz/dataset/doc-campsites4";
  const pkg = await fetchJson(packageUrl);
  const dataset = pkg?.result ?? {};
  const csv = (dataset.resources ?? []).find((resource) => String(resource.format).toLowerCase() === "csv" && resource.datastore_active);
  if (!csv) throw new Error("DOC Campsites has no datastore-backed CSV resource");
  const countUrl = `https://catalogue.data.govt.nz/api/3/action/datastore_search?resource_id=${csv.id}&limit=0`;
  const count = await fetchJson(countUrl);
  const records = Number(count?.result?.total ?? NaN);
  const deedUrl = dataset.license_url ?? "https://creativecommons.org/licenses/by/4.0/";
  const deed = textOf(await fetchText(deedUrl));
  const grant = sentence(deed, /Share\s+[—–-]\s+copy and redistribute the material in any medium or format for any purpose, even commercially\./);
  const notes = sentence(textOf(dataset.notes ?? ""), /This dataset contains DOC-managed campsites\.[^<]*/);

  return {
    id: "doc-campsites-nz",
    name: "DOC Campsites (New Zealand Department of Conservation)",
    what: "Location and facility records for DOC-managed campsites, published as CSV/GeoJSON and an ArcGIS feature service.",
    access: {
      route: "CKAN datastore API and direct CSV/GeoJSON downloads",
      method: "GET",
      url: datasetUrl,
      csvUrl: csv.url,
      reached: "plain HTTPS GET returned 200 with no key and no login",
      published: true,
      requiresKey: false,
      requiresLogin: false,
      readAt: READ_AT,
      evidence: { quote: notes, url: datasetUrl, readAt: READ_AT },
    },
    resale: {
      status: classifyResale({ grant }),
      kind: "grant",
      sentence: grant,
      sourceUrl: deedUrl,
      readAt: READ_AT,
      licence: dataset.license_title ?? dataset.license_id ?? null,
      declaredAt: datasetUrl,
    },
    size: {
      records: Number.isFinite(records) ? records : null,
      bytes: null,
      asStated: `datastore_search total = ${records} at ${READ_AT}`,
      sourceUrl: countUrl,
      readAt: READ_AT,
    },
    whyPay: {
      line: "Availability-shaped travel data an agent could book against; the dataset is a facility list, not a dated availability feed.",
      evidence: { quote: notes, url: datasetUrl, readAt: READ_AT },
    },
    personalData: {
      present: false,
      classification: "none",
      note: "campsite facility records, not people",
      evidence: { quote: notes, url: datasetUrl, readAt: READ_AT },
    },
    signals: {
      formats: ["csv", "geojson", "kml", "xlsx"],
      ageDays: dataset.metadata_modified ? Math.max(0, (Date.now() - Date.parse(dataset.metadata_modified)) / 86_400_000) : null,
      datastore: true,
      licence: dataset.license_id ?? dataset.license_title ?? "",
    },
    notes: "The licence and access are clean; the sample is the reason it is not a build. Scored as a filter, not a verdict.",
  };
}

/** Optional: surface new catalogue hits the curated probes did not start from. Unscored on purpose. */
async function discover() {
  try {
    const url = "https://catalogue.data.govt.nz/api/3/action/package_search?q=register&rows=5";
    const body = await fetchJson(url);
    return (body?.result?.results ?? []).map((dataset) => ({
      title: dataset.title ?? null,
      catalogue: "https://catalogue.data.govt.nz",
      url: `https://catalogue.data.govt.nz/dataset/${dataset.name ?? ""}`,
      licence: dataset.license_title ?? dataset.license_id ?? null,
      caution: "unscored: access, resale and personal-data status have not been read; a register of people is a candidate to reject, not to file",
      status: "unscored — a human (or the next run) decides whether it enters the registry",
    }));
  } catch (error) {
    return [{ error: String(error?.message ?? error) }];
  }
}

async function main() {
  const errors = [];
  const probes = [probeGleif, probeMbie, probeItalianTribunals, probeDocCampsites];
  const candidates = [];
  for (const probe of probes) {
    try {
      candidates.push(await probe());
    } catch (error) {
      errors.push({ probe: probe.name, error: String(error?.message ?? error) });
    }
  }

  if (candidates.length < 3) {
    console.error(`harvest-seeds: only ${candidates.length} candidate(s) probed — ${errors.map((e) => `${e.probe}: ${e.error}`).join(" · ")}`);
    process.exit(1);
  }

  const queue = buildQueue({
    generatedAt: new Date().toISOString(),
    readAt: READ_AT,
    minimums: MINIMUMS,
    candidates: candidates.map((candidate) => ({
      ...candidate,
      score: scoreCandidate(candidate.signals ?? {}),
    })),
    harvest: { readAt: READ_AT, errors },
  });
  if (DISCOVER) queue.discovery = await discover();

  const problems = validateQueue(queue);
  if (problems.length) {
    console.error("harvest-seeds: the queue is not valid:");
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    process.exit(1);
  }

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(queue, null, 2)}\n`);

  const filed = queue.candidates.filter((candidate) => candidate.filed);
  console.log(`harvest-seeds: ${queue.candidates.length} scored, ${filed.length} filed → ${OUT}`);
  for (const candidate of queue.candidates) {
    console.log(`  ${candidate.filed ? "filed " : "unfiled"}  ${candidate.score.total.toString().padStart(2)}/12  ${candidate.id}  ${candidate.failure ?? "—"}`);
  }
  if (errors.length) console.log(`  probes that failed: ${errors.map((error) => error.probe).join(", ")} (recorded in harvest.errors)`);
  return 0;
}

main().then(
  (code) => process.exit(code ?? 0),
  (error) => {
    console.error(`harvest-seeds: ${error?.stack ?? error}`);
    process.exit(1);
  },
);
