#!/usr/bin/env node
/**
 * Build `data/municipal-socrata/portals.json` — the 100 most populous US city/county
 * jurisdictions that run a Socrata portal (#723).
 *
 * Network half, run by hand; the committed list is what CI reads. Sources:
 *   - the commondataio / datenoio portal registry (Socrata, US, local government),
 *   - Census PEP 2024 city and county population estimates.
 *
 * The selection is jurisdiction population, not portal dataset count: "largest municipal"
 * means the largest municipality. Jurisdictions without a Socrata portal are out of scope,
 * so this is the 100 largest municipalities *among Socrata users*, not the 100 largest US
 * cities. The list and its population sources are committed so the scan can be re-run.
 *
 *   node scripts/build-municipal-portals.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data/municipal-socrata/portals.json");
const REGISTRY = "https://raw.githubusercontent.com/datenoio/dataportals-registry/main/data/datasets/catalogs.jsonl.zst";
const PLACES = "https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv";
const COUNTIES = "https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/counties/totals/co-est2024-alldata.csv";
const READ_AT = "2026-12-05";
const LIMIT = 100;

const EXCLUDE = /school|police|health|appraisal|airport|library|court|league|transit|unknown|local government of|public schools|board of health|state of|university|college/i;

function norm(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normPlaceName(value) {
  return String(value ?? "")
    .replace(/\s+\((balance|balance\))$/i, "")
    .replace(/\s+(city|town|village|borough|municipality|township|urban county|metro government|consolidated government)$/i, "")
    .trim();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

function loadPopulation(text, { levels, nameKey, popKey }) {
  const rows = parseCsv(text);
  const header = rows[0];
  const index = Object.fromEntries(header.map((name, i) => [name, i]));
  const map = new Map();
  for (const row of rows.slice(1)) {
    if (!levels.includes(row[index.SUMLEV])) continue;
    const name = normPlaceName(row[index[nameKey]]);
    const state = row[index.STNAME];
    const population = Number(row[index[popKey]]);
    if (!name || !state || !Number.isFinite(population)) continue;
    /* 162 (incorporated place) wins over 061 (New England town) on a name collision. */
    if (!map.has(`${norm(name)}|${norm(state)}`)) map.set(`${norm(name)}|${norm(state)}`, population);
  }
  return map;
}

/** Registry owner names are prose; this extracts the place/county a person would recognise. */
function jurisdictionOf(entry) {
  const raw = String(entry.owner?.name ?? "").replace(/\s+/g, " ").trim();
  if (!raw || EXCLUDE.test(raw)) return null;
  let name = raw
    .replace(/^The /i, "")
    .replace(/^City and County of /i, "")
    .replace(/^City of /i, "")
    .replace(/^City Of /i, "")
    .replace(/^County of /i, "")
    .replace(/^Town of /i, "")
    .replace(/^Village of /i, "")
    .replace(/, Parish of .*$/i, "")
    .replace(/ County Government$/i, " County")
    .replace(/ City Government$/i, " City")
    .replace(/ Government$/i, "")
    .replace(/ Data Catalog$/i, "")
    .replace(/ Open Performance$/i, "")
    .replace(/, (CA|IL|MD|VA|MN|MO|GA|TX|OH|IN|FL|OR|NV|NY|PA|CT|RI|MA|IA|WI|TN|LA|AR|AZ|HI|NJ|CO|ND|SD|WY|SC|MI|AL|WA|NC|UT|NM|KS|NE|KY|OK|ME|NH|VT|DE|WV|ID|MT|AK|SD)$/i, "")
    .replace(/, (Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)$/i, "")
    .replace(/ (Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)$/i, "")
    .replace(/^Kenneth Mejia, /i, "")
    .replace(/ City Controller\.$/i, "")
    .trim();
  let state = entry.coverage?.[0]?.location?.subregion?.name ?? "";
  if (/^Metro Nashville/i.test(name)) { name = "Nashville-Davidson metropolitan government"; state = state || "Tennessee"; }
  if (/^Carson City/i.test(name)) { name = "Carson City"; state = state || "Nevada"; }
  if (/^Prince George County$/i.test(name)) name = "Prince George's County";
  if (/^Marin$/i.test(name)) name = "Marin County";
  if (/^Queen Anne/i.test(name)) { name = "Queen Anne's County"; state = state || "Maryland"; }
  if (/^Moreno Valley/i.test(name)) { name = "Moreno Valley"; state = state || "California"; }
  if (/^Corona/i.test(name)) { name = "Corona"; state = state || "California"; }
  if (/^Gainesville$/i.test(name)) { state = state || "Florida"; }
  if (/^Parker$/i.test(name) || /Parker/i.test(name)) { state = state || "Colorado"; }
  if (/^Richmond$/i.test(name) && !state) { state = "California"; }
  if (/^Baton Rouge/i.test(name)) { name = "Baton Rouge"; state = state || "Louisiana"; }
  if (/^Clermont County Auditor$/i.test(name)) name = "Clermont County";
  if (/^County of /i.test(raw)) name = name.replace(/^/, "");
  const kind = /county|parish/i.test(name) || /^County of /i.test(raw) ? "county" : "city";
  return { name, state, kind, raw };
}

function hostOf(entry) {
  const link = String(entry.link ?? "").replace(/\/+$/, "");
  try {
    return new URL(link.startsWith("http") ? link : `https://${link}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

function hostScore(host) {
  let score = 0;
  if (/^data\./.test(host)) score += 20;
  if (/^opendata\./.test(host)) score += 18;
  if (/^datacatalog\./.test(host)) score += 16;
  if (/^datahub\./.test(host)) score += 14;
  if (/demo|internal|performance|covid19|controllerdata|fiscalfocus|stat\.|dashboard|corstat|impact\.|sharefulton|policeview|norfolk-performance|chicago\.socrata|cityofchicago-v2/.test(host)) score -= 100;
  if (/arcgis/.test(host)) score -= 1000;
  return score;
}

async function main() {
  console.log("fetching registry and census…");
  const [registryText, placesText, countiesText] = await Promise.all([
    (async () => zlib.zstdDecompressSync(Buffer.from(await (await fetch(REGISTRY)).arrayBuffer())).toString("utf8"))(),
    fetchText(PLACES),
    fetchText(COUNTIES),
  ]);
  const registry = registryText.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const places = loadPopulation(placesText, { levels: ["162", "061"], nameKey: "NAME", popKey: "POPESTIMATE2024" });
  const counties = loadPopulation(countiesText, { levels: ["050"], nameKey: "CTYNAME", popKey: "POPESTIMATE2024" });

  const entries = registry.filter(
    (entry) => entry.software?.id === "socrata" && entry.coverage?.[0]?.location?.country?.id === "US" && /local government/i.test(entry.owner?.type ?? ""),
  );
  const byJurisdiction = new Map();
  for (const entry of entries) {
    const host = hostOf(entry);
    const jurisdiction = jurisdictionOf(entry);
    if (!host || !jurisdiction) continue;
    const key = `${norm(jurisdiction.name)}|${norm(jurisdiction.state)}`;
    if (!byJurisdiction.has(key)) byJurisdiction.set(key, { ...jurisdiction, hosts: [] });
    byJurisdiction.get(key).hosts.push(host);
  }

  const candidates = [];
  for (const item of byJurisdiction.values()) {
    const hosts = [...new Set(item.hosts)].filter((host) => hostScore(host) > -1000).sort((a, b) => hostScore(b) - hostScore(a));
    if (hosts.length === 0) continue;
    const population = (item.kind === "county" ? counties : places).get(`${norm(item.name)}|${norm(item.state)}`)
      ?? places.get(`${norm(item.name)}|${norm(item.state)}`)
      ?? counties.get(`${norm(item.name)}|${norm(item.state)}`)
      ?? null;
    candidates.push({
      id: hosts[0],
      domain: hosts[0],
      aliases: hosts.slice(1),
      jurisdiction: /county|parish/i.test(item.name) ? `${item.name}` : `City of ${item.name}`,
      name: item.name,
      state: item.state,
      kind: item.kind,
      population,
      populationSource: population === null ? null : item.kind === "county" ? COUNTIES : PLACES,
    });
  }

  /* Domains the Socrata catalog lists as local-government portals but the registry omits. */
  const SUPPLEMENT = [
    { domain: "data.miamigov.com", name: "Miami", state: "Florida", kind: "city" },
    { domain: "performance.cityofrc.us", name: "Rancho Cucamonga", state: "California", kind: "city" },
    { domain: "richlandcounty-erppro.data.socrata.com", name: "Richland County", state: "Wisconsin", kind: "county" },
  ];
  for (const item of SUPPLEMENT) {
    if (candidates.some((entry) => entry.domain === item.domain)) continue;
    const population = (item.kind === "county" ? counties : places).get(`${norm(item.name)}|${norm(item.state)}`) ?? null;
    candidates.push({
      id: item.domain,
      domain: item.domain,
      aliases: [],
      jurisdiction: item.kind === "county" ? item.name : `City of ${item.name}`,
      name: item.name,
      state: item.state,
      kind: item.kind,
      population,
      populationSource: population === null ? null : item.kind === "county" ? COUNTIES : PLACES,
    });
  }

  /* Registry names a few county portals after a city, and lists one county twice.
     These corrections are the difference between a scan of "the county's portal" and a
     scan labelled with the wrong jurisdiction — the population denominator depends on it. */
  const countyPop = (name, state, fallback) => counties.get(`${norm(name)}|${norm(state)}`) ?? fallback;
  const DROP = new Set(["datahub.smcgov.org"]);
  for (const item of candidates) {
    if (item.domain === "data.sandiegocounty.gov") {
      Object.assign(item, { jurisdiction: "San Diego County", name: "San Diego County", kind: "county", population: countyPop("San Diego County", "California", 3298799) });
    }
    if (item.domain === "data.sccgov.org") {
      Object.assign(item, { jurisdiction: "Santa Clara County", name: "Santa Clara County", kind: "county", population: countyPop("Santa Clara County", "California", 1926325) });
    }
    if (item.domain === "data.sonomacounty.ca.gov") {
      Object.assign(item, { jurisdiction: "Sonoma County", name: "Sonoma County", kind: "county", population: countyPop("Sonoma County", "California", 485375) });
    }
    if (item.domain === "data.sfgov.org") {
      item.aliases = [...new Set([...(item.aliases ?? []), "data.sf.gov"])];
    }
    if (item.domain === "data.chattlibrary.org") {
      item.id = "chattadata.org";
      item.domain = "chattadata.org";
      item.aliases = [...new Set([...(item.aliases ?? []), "data.chattlibrary.org"])].filter((host) => host !== item.domain);
    }
  }
  const kept = candidates.filter((item) => !DROP.has(item.domain) && !(item.domain === "chattadata.org" && item.aliases?.includes("chattadata.org")));
  /* Carson City is a Nevada county-equivalent, and the registry's local-government set omits it. */
  if (!kept.some((item) => item.domain === "carsoncity.data.socrata.com")) {
    kept.push({
      id: "carsoncity.data.socrata.com",
      domain: "carsoncity.data.socrata.com",
      aliases: [],
      jurisdiction: "Carson City",
      name: "Carson City",
      state: "Nevada",
      kind: "county",
      population: countyPop("Carson City", "Nevada", 58148),
      populationSource: COUNTIES,
    });
  }
  candidates.length = 0;
  candidates.push(...kept);

  const unmatched = candidates.filter((item) => item.population === null);
  const ranked = candidates
    .filter((item) => item.population !== null)
    .sort((a, b) => b.population - a.population)
    .slice(0, LIMIT);
  if (ranked.length < LIMIT) throw new Error(`only ${ranked.length} portals with a population; need ${LIMIT}`);
  if (unmatched.length) console.log(`unmatched populations (excluded): ${unmatched.map((item) => `${item.name}, ${item.state}`).join("; ")}`);

  const payload = {
    schemaVersion: 1,
    builtAt: READ_AT,
    selection: {
      method: `the ${LIMIT} most populous US city/county jurisdictions that operate a Socrata portal; non-Socrata jurisdictions are out of scope`,
      registry: REGISTRY,
      populationYear: 2024,
      placesSource: PLACES,
      countiesSource: COUNTIES,
      readAt: READ_AT,
    },
    portals: ranked.map((item) => ({
      id: item.id,
      domain: item.domain,
      aliases: item.aliases,
      jurisdiction: item.jurisdiction,
      state: item.state,
      kind: item.kind,
      population: item.population,
      populationSource: item.populationSource,
    })),
  };
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`wrote ${ranked.length} portals to ${OUT}`);
  console.log(`largest: ${ranked.slice(0, 5).map((item) => `${item.jurisdiction} (${item.population.toLocaleString()})`).join(", ")}`);
  console.log(`smallest kept: ${ranked.at(-1).jurisdiction} (${ranked.at(-1).population.toLocaleString()})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
