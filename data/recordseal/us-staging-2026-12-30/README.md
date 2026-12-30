# Recordseal US free-dataset staging — 2026-12-30

Row #2159. The staged data, saved terms pages and the authoritative manifest live at
`/srv/warehouse/datasets/recordseal/` (not in this repository). This file records the
state verified by lane `lane/2159-stage-the-us-free-datasets-for-recordseal-2` on
2026-12-29 ~23:50 UTC and points at the canonical manifest hashes.

## Staging root

- Root: `/srv/warehouse/datasets/recordseal` (1,509,006 bytes)
- Canonical machine-readable manifest: `/srv/warehouse/datasets/recordseal/manifest.jsonl`
  — sha256 `8a0e1bfbf071ae5635e0a906a4ec7a5086f89a136a0091b95a3203d6525fc543`
- Human manifest: `/srv/warehouse/datasets/recordseal/manifest.md`
  — sha256 `22c30bf6319598112ca78df2f5231fc6e289a63902549b13e870df99e6dcf24c`
- Provenance manifest: `/srv/warehouse/datasets/recordseal/provenance/raw-manifest.json`
  — sha256 `e90a3ebb03579730ba5482fe78dcb147569f59fb32a5e8858d38db5840fdac7b`
- Inventory (20 already-staged property / court-docket / municipal rows, including the
  three staged sources below): `/srv/warehouse/datasets/recordseal/inventory.jsonl`
- Disk free on `/srv/warehouse`: **1,283,534,729,216 bytes (1.28 TB, 1.17 TiB)** —
  `df -B1 --output=avail /srv/warehouse` at 2026-12-29 23:55 UTC. Floor is 200 GB; not approached.
- No purchases, no paid accounts, no logins, no keys; public endpoints and public files only.

## Staged sources (3 free US sources)

| id | family | slice | slice rows | slice sha256 | licence / terms | terms saved |
|---|---|---|---:|---|---|---|
| `ny-property-assessment-rolls` | property | `raw/ny-property-assessment-slice-1000.csv` (403,948 B) | 1,000 | `5459b57fc85378ef3dd553a12e70210270ede6d1ee4d88cf759bea0aa1c94077` | OPEN-NY Terms of Use (flag: automated-access clause) | `terms/open-ny-terms-of-use.pdf` + `.txt` |
| `chicago-traffic-crashes` | municipal-traffic | `raw/chicago-traffic-crashes-slice-500.csv` (283,291 B) | 500 | `d829e60dfcaa9db23df7390b8244f510c69a0af32fea79d18bdaae28d006e5c8` | City of Chicago Data Terms of Use (flag: disclaimer obligation) | `terms/chicago-data-terms-of-use.html` |
| `courtlistener-dockets-2026-09-30` | court-docket | `raw/courtlistener-dockets-slice-500.csv` (210,574 B) | 500 | `5dbefd7d69b7a36af73ebcf56c9455d3c0f12eb50c2cbe191d666a6daf9e6523` | Public Domain Mark 1.0 (Free Law Project) | `terms/courtlistener-bulk-data.html` |

Full existing files referenced by the manifest and verified on disk:

- NY full roll: `/srv/warehouse/datasets/batch1/raw/ny-property-assessment-rolls/rows.csv`
  (9,244,206,299 B), sha256 `22b722cede70794ac8ce06fe86e28481a44720718383d2997294cd709b3e036b`.
- CourtListener dockets snapshot: `/srv/warehouse/datasets/batch2/raw/courtlistener-dockets-2026-09-30/dockets-2026-09-30.csv.bz2`
  (5,144,011,100 B), sha256 `f40588851cee0d95696c40b8740106473f83ea3ffd8745799e03c42a15b9399b`.

## Terms quotes (exact from saved pages where noted)

- OPEN-NY: "So long as you are not doing anything malicious with NYS data, you may use it as you wish, subject to no other requirements."
- Chicago: "The City makes this data available on an “as is” basis and explicitly disclaims any representations and warranties, including, without limitation, the implied warranties of merchantability and fitness for a particular purpose."
- CourtListener: "Our bulk data files are free of known copyright restrictions." (Public Domain Mark 1.0, https://creativecommons.org/publicdomain/mark/1.0/)

Flags requiring case-by-case licence review before production use:

- OPEN-NY Terms of Use, Public Participation: "You must not create accounts with OPEN-NY or access the site through unauthorized means, including but not limited to, by using an automated device, script, bot, spider, crawler or scraper." The staged slice was fetched through the documented Socrata resource API (`https://data.ny.gov/resource/7vem-aaz7.csv?$limit=1000`), not a scraper.
- Chicago Terms of Use: any application using the data must display the City's required disclaimer.
- CourtListener: Public Domain Mark 1.0; no automated-access or commercial-reuse prohibition found.

## Verification performed in this lane

- All three slice files exist, SHA-256 matches `manifest.jsonl`, and CSV data row counts are
  1,000 / 500 / 500 (header + data lines: 1,001 / 501 / 501).
- Saved terms files exist and all `terms_quote` values match after whitespace/quote/HTML-tag
  normalisation.
- `provenance/raw-manifest.json` paths, SHA-256 values, retrieval times and terms file links
  match the files on disk.
- Both full files named in the manifest exist and match their recorded SHA-256 (NY full hash
  matches the manifest's `22b722ce…` prefix as well).
- `manifest.jsonl` has 3 `staged_source` records; `inventory.jsonl` has 20 inventory records.
- `/srv/warehouse` free space is 1.28 TB, above the 200 GB floor.

Known manifest text defect recorded, not silently fixed: `manifest.jsonl` record
`courtlistener-dockets-2026-09-30` has `terms_quote_2` set to "Bulk data files are streamed
to an AWS S3 bucket.", while the saved page says "As they are generated, bulk data files are
streamed to an AWS S3 bucket." (the `terms_quote` used for the licence decision is exact).
The lane sandbox is read-only outside the worktree, so the canonical file under
`/srv/warehouse` could not be edited from here; the exact sentence is recorded above.

Retention class in `provenance/raw-manifest.json`: `KEEP` for all three slices (point-in-time
slices cited by the manifest/receipt, each < 0.5 MB); no raw file was deleted, moved or
compressed in this pass.
