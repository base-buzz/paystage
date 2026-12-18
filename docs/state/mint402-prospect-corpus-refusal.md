# #1334 — the 106 prospects cannot supply the mint402 test corpus

**2026-12-15.** Row #1334 was auto-filed from `docs/proposals/mint402-prospect-test-corpus.md` by
`check-artefacts-filed` after R375 had already disproved the proposal's premise and #1263 had built the
corpus from open-data portals instead. Its done-when cannot be met:

> at least one submission per shape (CSV, XLSX, JSON, ZIP, PDF) is in the mint corpus from a prospect's
> data, the failures are rows, and the corpus page states which shapes passed.

## Why the done-when is impossible

1. **The 106 prospects publish no machine-readable datasets.** R375 (2026-12-14) probed all 106 and found
   0 genuine datasets: 82 homepage-only, 12 robots-blocked, 10 no-machine-endpoint, and the 2 JSON links
   were PWA manifests. Re-probed the live `public.prospects` table on 2026-12-15 (106 rows): 79 homepages
   answered 200, 0 linked a `.csv`, `.xlsx` or `.zip`, 2 linked `.json` (`www.dca.ca.gov`,
   `www.iowatreasurer.gov` — both PWA manifests), and 20 linked PDFs (forms, press releases and
   announcements, not datasets). There is no prospect dataset to submit.
2. **PDF is not a shape the mint corpus handles.** `scripts/lib/mint402-corpus.mjs` defines
   `SHAPES = ["csv", "json", "xlsx", "zip", "api"]` and `analyzeSource` throws `unsupported shape` for a
   PDF; the shipped wave-one artefact holds `csv=3, json=1, xlsx=2, zip=2, api=2`. There is no PDF parser
   in `apps/console/src/lib/mint` or in the corpus scripts. Requiring a PDF submission asks for a shape
   that does not exist in the corpus.
3. **The proposal is superseded, not open.** R375 added #1258 (build the corpus from open-data portals
   instead) and #1263 delivered it: ten sources from eight CKAN/Socrata portals covering CSV, JSON, XLSX,
   ZIP and API, guarded by `scripts/check-mint402-corpus.mjs` and rendered by the corpus licence page
   (#1303). Since there are no prospect submissions, "the failures are rows" has nothing to record.

## What was measured here

`node` probe of the live `public.prospects` rows on 2026-12-15 (8 concurrent homepage fetches, 8 s
timeout, 1 error): 106 hosts · 79 status 200 · 0 CSV links · 0 XLSX links · 0 ZIP links · 2 JSON links
(both manifests) · 20 PDF links. Full per-host probe stored in the lane worktree's ignored
`artefacts/prospect-shape-probe-2026-12-15.json`; no prospect PII is stored.

**Conclusion:** the row is released rather than forced. The corpus already exists in the only form the
sources support; a new row would need to name a real shape or a real publisher dataset, not "the 106
prospects" and not PDF.
