# #685 — the alpha manifest: 150 public data sources

Read date **2026-12-03**. Manifest: `docs/state/alpha-manifest.json` — **moved to `loop.documents` on 2026-12-12** (MOAT.md §2: a curated target set is
strategy, not product), so it has no link here and it is not in this tree.
Scanner: `bin/alpha-manifest.mjs`. Guard: `scripts/check-alpha-manifest.mjs`.
Plan: [`docs/plan/alpha-manifest.md`](../plan/alpha-manifest.md).

The operator's question, 2026-12-03: **which datasets can be wrapped and distributed quickly, by
reproducing or deriving something an agent would pay for** — sources to investigate for new alpha,
not x402 questions. This note carries the top ten and what each would become. No backlog row is
filed; the choice is the operator's.

## What was scored, and how

**150 sources, all probed** (0 unprobed — the probe finished inside the window):

| population | rows | where they came from |
|---|---:|---|
| CKAN, reused | 40 | `/work/ops/docs/state/goldmines.json` (read-only, 700 datasets scored 2026-12-02), top-scored, 2 per organisation |
| CKAN, fresh | 60 | `package_search` on `catalogue.data.govt.nz` and `data.gov.ie`, 16 theme queries, 2 per organisation |
| curated registers/APIs | 50 | `scripts/lib/alpha-sources.mjs`, each naming its own register and access URL |

One bounded GET per source page (20 s timeout, identifying UA), one `robots.txt` per host. **No
key, no login, no captcha, no paid API.** A source that needs any of those was recorded as
key-gated and left alone: 4 curated sources were key-gated, 14 rows sit behind a robots
disallow, and 54 of 150 have `unknown` resale because no decisive reuse sentence could be read on
the pages probed.

**Scoring.** The four buyer-value axes are `scoreCandidate()` from
`scripts/lib/harvest-seeds.mjs`, reused unchanged: usefulness (machine formats), freshness (age),
cost (datastore/API present), licence — 0–12. Added: **history** (0–3, from the years the source
itself states) and **effort** (0–3, inverse hours to a first record, from the access shape).

```
rankScore = 10 × buyerValue + history + effort      (max 126)
```

Both new axes at their maximum add 6, less than one buyer-value point (10), so they reorder rows
*inside* a buyer-value tier and can never promote a weaker source past a stronger one. History was
stated by 17 of 150 and is `unknown` (score 0) for the rest — no range was inferred; effort was
estimated for 146, and the 4 key-gated rows carry `null` hours rather than a guess.

Resale vocabulary is `open` / `restricted` / `unknown`, decided by a verbatim sentence with its
URL and read date. "Public" is not a status word here. A prohibition wins over a grant; no
sentence is `unknown`; a licence title counts only when it is the source's own printed statement.
A register of identifiable individuals is flagged `personal data` and excluded from the top ten
(reruns of the tribunals shape). One dataset whose own catalogue entry says **superseded** was
excluded from the top ten on the same principle: a withdrawn dataset cannot be a product.

The top ten rule is stated in the JSON: highest rankScore among rows whose probe was ok, whose
resale is not unknown, whose effort is estimated, which are not personal data or superseded, and
whose publisher is national or international rather than a single local authority — one row per
publisher. The scope rule is mechanical (`publisherScope()` reads the catalogue's organisation
field) because the four axes price **wrappability**, not the number of buyers; without it a
one-council park polygon displaces a national register.

## The top ten

| # | source | publisher | resale | history | effort | rank |
|---|---|---|---|---|---:|---:|
| 1 | World Development Indicators | World Bank | open (CC BY 4.0) | 1960–2025, 66 y | 1 h | 126 |
| 2 | Dog Control Statistics | NZ Ministry for Cities, Environment, Regions and Transport | open (CC BY 3.0 NZ) | not stated | 1 h | 123 |
| 3 | GEA-NZ common business capabilities model | NZ Government Digital Delivery Agency | open (CC BY 4.0) | not stated | 1 h | 123 |
| 4 | USPTO patent publications | USPTO | open (public domain) | not stated | 3 h | 122 |
| 5 | Allocated Water Take — Seasonal Water Allocation | NZ (Co-Lab / regional councils) | open (CC BY 4.0) | not stated | 4 h | 121 |
| 6 | Securities Issues Statistics | Central Bank of Ireland | open (CC BY 4.0) | 2009–2020, 12 y | 1 h | 116 |
| 7 | Foreign Earnings Deduction statistics | Revenue Commissioners (IE) | open (CC BY 4.0) | 2017–2022, 6 y | 1 h | 115 |
| 8 | Agricultural and horticultural land use | NZ Ministry for the Environment | open (CC BY 4.0) | 2002–2019, 18 y | 2 h | 115 |
| 9 | Contaminants in sediments in the marine environment | Marine Institute (IE) | open (CC BY 4.0) | since 1992, 35 y | 4 h | 114 |
| 10 | Planning Application Sites | IE Dept of Housing, Local Government and Heritage | open (CC BY 4.0) | since 2012, 15 y | 4 h | 114 |

### 1. World Bank World Development Indicators

- **What:** country-year development panel — GDP, population, health, education, energy — from
  1960 to 2025, one indicator per request, JSON/XML/CSV.
- **Derived record:** one indicator for one country or peer group, returned as a tidy
  `country, year, value, unit, indicator` table with the vintage and licence attached.
- **Resale:** `open`. "This dataset is licensed under Creative Commons Attribution 4.0" —
  <https://datacatalog.worldbank.org/search/dataset/0037712>, read 2026-12-03. History: "Temporal
  Coverage 1960 - 2025", same URL.
- **Effort:** 1 h — one unauthenticated request returns records as JSON.
- **Why an agent pays:** every macro question an agent answers about a country (market entry,
  sovereign risk, development finance) needs a cited number, and the WDI is the number most
  counterparties accept. The value is a stable, unit-labelled panel with the CC BY attribution
  already attached, so the agent can quote it without a licence review.

### 2. Dog Control Statistics (New Zealand)

- **What:** national dog registration, owner and infringement statistics built from the National
  Dogs Database and council returns; XLSX/CSV on the catalogue.
- **Derived record:** a normalised `territorial_authority, year, registrations, infringements,
  classification` table — the catalogue's own three-source join, made machine-readable.
- **Resale:** `open`. "License Creative Commons Attribution 3.0 New Zealand" —
  <https://catalogue.data.govt.nz/dataset/dog-control-statistics>, read 2026-12-03. History: the
  dataset page states no coverage period, so the manifest records `unknown`, not a guess.
- **Effort:** 1 h — the catalogue exposes the table through its datastore API.
- **Why an agent pays:** it is the only national denominator for pet populations by local
  authority. Pet insurers, veterinary chains and local-market analysts buy that denominator, and
  an agent answering "how many registered dogs in this district" currently has to find and parse
  a spreadsheet. This is a thin subject with a real, narrow buyer; it ranks second because the
  four axes price how easy a source is, not how large its market is.

### 3. GEA-NZ common business capabilities model

- **What:** the New Zealand government's common business-capability taxonomy — a controlled
  vocabulary mapping government functions to capability codes, CSV/XLSX/XML.
- **Derived record:** `function → capability code → parent capability`, plus a lookup endpoint
  that maps free text about a public-sector function onto the official code.
- **Resale:** `open`. "License Creative Commons Attribution 4.0 International" —
  <https://catalogue.data.govt.nz/dataset/geanz-common-business-capabilities-model>, read
  2026-12-03. History: not stated on the page read.
- **Effort:** 1 h — the taxonomy is already tabular.
- **Why an agent pays:** GovTech vendors and consultants must tag bids and business cases with
  GEA-NZ codes; an agent that maps a described function to the right capability saves that
  lookup. The market is New Zealand public-sector suppliers — small, but they pay for compliance
  artefacts.

### 4. USPTO patent publications

- **What:** US patent application and grant bibliographic data — applicants, IPC/CPC classes,
  dates, titles — via the USPTO's bulk and IBD APIs.
- **Derived record:** one patent record per publication number with applicant, class, filing and
  publication dates, and a citation-ready provenance block.
- **Resale:** `open`. "Pursuant to federal law, most government-produced materials appearing on
  this website are not subject to copyright restrictions within the United States and are
  therefore in the public domain." — <https://www.uspto.gov/terms-use-uspto-websites>, read
  2026-12-03. History: the pages probed do not state a coverage start, so `unknown`.
- **Effort:** 3 h — a paginated API with no key.
- **Why an agent pays:** patent diligence is a repeated, high-value question ("who filed in this
  class last quarter", "is this claim anticipated"), and the official record is free but awkward.
  An agent that returns a clean, dated record with the publication number as the key is buying the
  agent out of PDF and bulk-file handling.

### 5. Allocated Water Take — Seasonal Water Allocation (New Zealand)

- **What:** combined view of water-take applications and authorisations with monthly/seasonal
  attributes, from the regional council IRIS system; ArcGIS service plus CSV/GeoJSON/GPKG.
- **Derived record:** `catchment, consent, season, allocated_volume, use_type` — the allocation
  picture per catchment, joined to consent metadata.
- **Resale:** `open`. "License Creative Commons Attribution 4.0 International" —
  <https://catalogue.data.govt.nz/dataset/allocated-water-take-seasonal-water-allocation>, read
  2026-12-03. History: not stated.
- **Effort:** 4 h — an ArcGIS service and a ZIP of geospatial files.
- **Why an agent pays:** water allocation is the binding constraint on NZ agricultural expansion
  and on infrastructure siting. An agent answering "is there allocable water in this catchment"
  for a farm purchase or a consent application needs this join, and the source is a GIS service
  most agents cannot query.

### 6. Securities Issues Statistics (Ireland)

- **What:** the Central Bank of Ireland's securities-issuance statistics as a CSV resource.
- **Derived record:** `instrument, residency, month, amount outstanding, net issues` series,
  normalised and dated, with the release vintage.
- **Resale:** `open`. "Licensed under: Creative Commons Attribution 4.0" —
  <https://data.gov.ie/dataset/securities-issues-of-irish-companies>, read 2026-12-03. History:
  the resource description states 2009–2020.
- **Effort:** 1 h — one CSV behind the catalogue's datastore.
- **Why an agent pays:** it is a primary series for Irish fund and debt issuance, used by
  fixed-income analysts and by agents answering "how much did Irish issuers print this quarter".
  The CSV is easy; the value is knowing which file is current and what the units are, which the
  derived record states.

### 7. Foreign Earnings Deduction statistics (Ireland)

- **What:** Revenue Commissioners statistics on the Foreign Earnings Deduction — claimants,
  amounts, years 2017–2022, CSV plus a PDF.
- **Derived record:** `year, claimants, amount_claimed, amount_allowed` table with the tax
  expenditure note and the source release attached.
- **Resale:** `open`. "Licensed under: Creative Commons Attribution 4.0" —
  <https://data.gov.ie/dataset/foreign-earnings-deduction-statistics>, read 2026-12-03. History:
  "period of time the dataset covers 2017-2022".
- **Effort:** 1 h.
- **Why an agent pays:** tax-expenditure questions are asked by accountants, relocation advisers
  and policy agents; the answer is a small, citable series that is currently buried in a PDF and
  a CSV with no schema. The derived record is the schema.

### 8. Agricultural and horticultural land use (New Zealand)

- **What:** land-use class by region and year, 2002–2019, adapted from the Agricultural
  Production Survey by the Ministry for the Environment and Stats NZ; shapefile, CSV, GeoPackage,
  Parquet.
- **Derived record:** `region, year, land_use_class, area_ha` panel, with the survey source and
  the clean/dirty flag named.
- **Resale:** `open`. "License Creative Commons Attribution 4.0 International" —
  <https://catalogue.data.govt.nz/dataset/agricultural-and-horticultural-land-use-clean-2002-2019>,
  read 2026-12-03. History: "2002 - 2019" is in the dataset's own title and description.
- **Effort:** 2 h — one CSV/Parquet download, no key.
- **Why an agent pays:** land-use change underpins agri-lending, emissions accounting and
  food-supply analysis. The official panel is spread across many resource files; an agent wants a
  single tidy table with years and hectares and the caveat that the "clean" series is the
  adapted one.

### 9. Contaminants in sediments in the marine environment (Ireland)

- **What:** sediment-sample contaminant concentrations around Ireland, collected since 1992, by
  station, substance and year; shapefile/CSV/WMS/GML/JSON.
- **Derived record:** `station, lat, lon, year, substance, concentration, unit, matrix` — a
  monitoring panel with the station geometry attached.
- **Resale:** `open`. "Licensed under: Creative Commons Attribution 4.0" —
  <https://data.gov.ie/dataset/contaminants-in-sediments-in-the-marine-environment>, read
  2026-12-03. History: "Sediment sample stations have been collected since 1992".
- **Effort:** 4 h — a geospatial service and shapefiles.
- **Why an agent pays:** environmental due diligence for offshore wind, ports and aquaculture
  needs a baseline by station and year; the data is public but spatially stored. A record that
  returns "the 2019 copper reading at this station" with geometry is the difference between an
  agent answering and an agent guessing.

### 10. Planning Application Sites (Ireland)

- **What:** the merged planning registers of participating Irish local authorities — all planning
  applications since 2012, with site geometry; ArcGIS service plus CSV/GeoJSON/XLSX/GPKG.
- **Derived record:** `application_ref, site_id, lat, lon, lodged_date, decision, decision_date,
  development_type` — one row per application, nationally consistent.
- **Resale:** `open`. "Licensed under: Creative Commons Attribution 4.0" —
  <https://data.gov.ie/dataset/planning-application-sites7>, read 2026-12-03. History: "includes
  all Planning Applications received since 2012".
- **Effort:** 4 h — an ArcGIS service and a ZIP of geospatial files.
- **Why an agent pays:** site-level planning history is the first question in Irish property
  diligence, and the merged national register is the only place it exists in one shape. An agent
  that answers "what was applied for on this site, and what was decided" with dates and a
  reference is directly billable to property, lending and development agents.

## What the manifest found that is worth more than the list

1. **Wrappability and buyer value diverge.** The four reused axes price machine formats,
   freshness, an API and an open licence — so a council dog-registration spreadsheet and the
   World Bank panel both score 12. Nothing in the existing vocabulary measures demand. The top
   ten is therefore a *feasibility* ranking, and the note above states a buyer case for each
   rather than pretending the score proves one.
2. **History is the weakest field in public data.** Only 17 of 150 sources state how far back
   their data goes, in words a machine can quote. Of the sources that do, 4 are single local
   authorities. A product that promises depth needs that sentence, and most portals do not
   publish it.
3. **Resale is unstated more often than it is forbidden.** 54 of 150 are `unknown`; 2 are
   restricted. The common failure is not a prohibitive licence but silence — which is why the
   manifest cannot promote those rows, however good they look.
4. **The commercial heavyweights did not make the ten.** GLEIF (CC0, 1 h), SEC EDGAR submissions,
   openFDA, Wikidata and legislation.gov.uk all scored 9–12 but state no coverage period on the
   pages read, so their history axis is 0 and they rank 96–117. They are the obvious next
   investigations, and the honest way to price them is to read their documentation for a coverage
   statement — not to assume one.

## Honest limits

- **Probe coverage:** one page per source, one robots.txt per host. A licence or coverage
  statement that lives behind a login, a JS app or a second page was not read; those rows are
  `unknown`, not guessed. Several curated terms pages returned 403/404 or timed out from this
  network, and those rows are `unknown` rather than inferred.
- **History `unknown` is 133 of 150.** That is a finding about the portals, but it also means the
  history axis carries little signal in this run.
- **Effort is an estimate**, priced from the access shape by one published table — not a
  stopwatch. Four key-gated sources carry no estimate at all.
- **The `unknown` resale rows are the largest gap to a shippable product.** Reading 54 terms
  pages is the next hour of work, not a new source of alpha.
- **No personal-data register entered the top ten**; the prober flags them and the guard checks
  the rule.

## What this opens

The next question is not another catalogue: it is **whether the resale sentence exists for the
54 unknowns**, starting with the ones that already score 10–12 on wrappability (GLEIF, SEC
submissions, openFDA, Wikidata, legislation.gov.uk). That is a reading task against named pages,
not a new population — and it is what would move a commercial heavyweight into the top ten.
