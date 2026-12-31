# RecordSeal entity-resolution precision and recall (row #2166)

Measured 2026-12-30 on the three staged US slices (2,000 raw records → 4,569 resolved
entities from `apps/recordseal/api/src/resolve.js`). The sample, the hand-check and the
metrics are committed beside this file:

| File | What it is |
|---|---|
| [sample.jsonl](sample.jsonl) | the published 200-entity sample with its raw-record evidence and blocking candidates |
| [hand-check.jsonl](hand-check.jsonl) | one hand-check verdict per sampled entity (200 rows) |
| [metrics.json](metrics.json) | the computed precision, recall and false-merge rates |
| [manifest.json](manifest.json) | frame counts, seed, source slice hashes and full-graph known false merges |
| [measure.mjs](measure.mjs) | recomputes every metric from the two files; `--staged-dir` re-derives the sample (needs #2165's `apps/recordseal/api/src/resolve.js`) |
| [measure.test.mjs](measure.test.mjs) | tests the sample/hand-check/metrics contract |

Run:

```sh
node apps/recordseal/graph/precision-recall/measure.mjs
node apps/recordseal/graph/precision-recall/measure.mjs --staged-dir /srv/warehouse/datasets/recordseal/raw
node --test apps/recordseal/graph/precision-recall/measure.test.mjs
```

The offline command and the tests are self-contained. `--staged-dir` re-derives the sample
from `/srv/warehouse/datasets/recordseal/raw` and requires row #2165's resolver
(`apps/recordseal/api/src/resolve.js`); without it the command exits 2 with that message.

## Method

**Frame.** Every entity produced by `buildGraph` on the three staged US slices
(`ny-property-assessment-rolls` 1,000 rows, `chicago-traffic-crashes` 500 rows,
`courtlistener-dockets-2026-09-30` 500 rows): 4,569 entities, of which 210 merge ≥2 raw
records and 4,359 are singletons (1,132 NY owner entities and 3,227 other singletons).

**Sample.** Deterministic stratified sample of 200 entities, seed
`recordseal-2166-sample-2026-12-30`; within each stratum entities are ordered by
`sha256(seed|key|entity_id)` and the first n are taken:

| Stratum | Population | Sampled |
|---|---:|---:|
| merged entities (n ≥ 2 raw records) | 210 | 100 |
| NY owner singletons (name-only resolution) | 1,132 | 50 |
| other singletons (addresses, parcels, crashes, courts, dockets) | 3,227 | 50 |

The merged stratum is where a false merge can occur; the NY-owner singletons are where a
missed name merge can occur; the other singletons are a control.

**Hand-check.** Each sampled entity was checked against its raw records and against
blocking candidates (same mailing address plus a distinctive shared name token, token
subset/superset, name join/punctuation variant, same house number+street for addresses,
same court/docket/pacer/case name for dockets). Verdicts:

- `correct_merge` — all records in the merged entity refer to the same real-world entity,
  corroborated by an exact identifier or a second attribute (same mailing address, same
  co-owner, same parcel address, or an organisation suffix).
- `false_merge` — records in the merged entity refer to different real-world entities.
- `unverified_merge` — same normalised name only, with conflicting mailing addresses and
  no shared co-owner; the merge is not confirmed (counted against strict precision, not
  counted as a known false merge).
- `correct_singleton` — no blocking candidate is the same real-world entity.
- `missed_merge` — the entity is a fragment or name variant of another entity.

A trust and its individual co-owner, and co-owners on the same parcel, are treated as
distinct entities (they are distinct legal persons). A `missed_with` entry is `confirmed`
when the two entities share a second attribute (same mailing address or the same raw
record) and `uncertain` when only a suffix/role differs.

## Results (200 entities hand-checked)

### Precision

| Metric | Count | Rate | 95% Wilson |
|---|---:|---:|---|
| Merge precision, strict (`correct_merge / merged checked`) | 95 / 100 | **95.0%** | 88.8%–97.8% |
| Merge precision, confirmed (`correct_merge / (correct_merge + false_merge)`) | 95 / 96 | **99.0%** | 94.3%–99.8% |
| Known false-merge rate, per merged entity | 1 / 100 | **1.0%** | 0.2%–5.4% |
| Known false-merge rate, per sampled entity | 1 / 200 | **0.5%** | — |
| Pairwise false-merge rate, strict (`(false + unverified) pairs / predicted pairs`) | 18 / 1,681 | **1.07%** | — |
| Pairwise false-merge rate, confirmed (`false pairs / predicted pairs`) | 14 / 1,681 | **0.83%** | — |

Verdicts: 95 `correct_merge`, 1 `false_merge`, 4 `unverified_merge`, 99
`correct_singleton`, 1 `missed_merge`.

**Known false merge in the sample:** entity #45 `HOMEOWNERS` (7 records) merges three
different associations — Point Of Woods Homeowners (r16, r55, r90, r124), Pinewood Manor
Homeowners (r542, r544) and Greenwhich Condominium Homeowners (r543). Cause: the NY
owner parser treats each owner slot as a separate owner name, so the generic second-slot
token `HOMEOWNERS` becomes its own entity and collides across associations (14 false
record pairs of 21).

**Full-graph scan:** the same rubric over all 210 merged entities finds 2 known false
merges — the sampled #45 `HOMEOWNERS` and #38 `Associates` (r14 Crescent Village
Associates vs r548 Washington Commons Associates) — a known false-merge rate of
**2 / 210 = 0.95%** of merged entities. The 4 unverified merges in the sample are
#2106 `Richard A Miller`, #1609 `Ann Chin-Ling Shieh`, #2795 `DAVID M KOONZ` and #2462
`Ting Wei Chiang` (same name, different mailing addresses, no shared co-owner).

### Recall

| Metric | Count | Rate | 95% Wilson |
|---|---:|---:|---|
| Entity recall, confirmed (correct merge/singleton, no confirmed missed merge) | 192 / 200 | **96.0%** | 92.4%–98.0% |
| Entity recall, strict (also counts uncertain missed merges) | 191 / 200 | **95.5%** | 91.7%–97.6% |
| Entities with a confirmed missed merge | 5 / 200 | **2.5%** | — |
| Entities with any missed merge | 6 / 200 | **3.0%** | — |
| Pairwise recall, confirmed (`true pairs / (true pairs + confirmed missed pairs)`) | 1,663 / 1,675 | **99.28%** | 98.7%–99.6% |
| Pairwise recall, strict (also counts uncertain missed pairs) | 1,663 / 1,679 | **99.05%** | — |

Pairwise counts: 1,681 predicted record pairs inside the 100 merged entities; 1,663 true
pairs; 14 false pairs; 4 unverified pairs; 12 confirmed missed pairs and 4 uncertain
missed pairs. Pairwise precision is 98.93% strict / 99.17% confirmed.

**Missed merges found in the sample** (all are name-variant / slot-fragmentation misses):

| Sampled entity | Missed entity | Confidence | Evidence |
|---|---|---|---|
| #7 `CTHoffman, L.P.` | #14 `CT Hoffman L.P.` | confirmed | same mailing address 25 Corporate Cir; name differs only by a space (6 record pairs) |
| #2709 `WILLIAM J CODY JR.` | #2756 `William Cody` | confirmed | same mailing address 88 Lowell St; name without middle initial/Jr (4 pairs) |
| #1609 `Ann Chin-Ling Shieh` | #1606 `Ann Chin-Ling Shieh (Trustee)` | confirmed | same mailing address 8 Warbler Way; role suffix (1 pair confirmed, 1 uncertain) |
| #2795 `DAVID M KOONZ` | #2894 `David Michael Koonz` | confirmed | same mailing address 7 Oakmont Ter; middle name expanded (1 pair confirmed, 1 uncertain) |
| #2883 `Self Reliance Ukranian Ameri-` | #2884 `can Federal Credit Union` | confirmed | one line-wrapped owner name split across two owner slots on r901; both entities reference the same raw record (entity-level fragmentation) |
| #2841 `Antonino Catalano` | #2773 `ANTONINO CATALANO SR.` | uncertain | same mailing address 113 Yardboro Ave; suffix SR. differs (2 pairs) |

## Known failure modes and thresholds

- **Owner-slot fragmentation (false merges and splits).** The NY roll stores a long
  organisation name across owner slots (`POINT OF WOODS` + `HOMEOWNERS`,
  `Crescent Village` + `Associates`, `Self Reliance Ukranian Ameri-` + `can Federal
  Credit Union`). Resolving each slot independently creates generic fragment entities
  (`HOMEOWNERS`, `Associates`, `Foundation, Inc.`) that collide across unrelated owners,
  and splits one organisation into two entities. This is the source of both known false
  merges and most missed merges.
- **Name-only merges need a second attribute.** A normalised-name match alone is not
  enough for common names: 4 of 36 sampled merged NY-owner entities had conflicting
  mailing addresses and no shared co-owner (`unverified_merge`). A threshold that
  requires a second attribute (same mailing address, co-owner or parcel address) would
  reject those 4, at the cost of splitting owners whose mailing address changed.
- **Suffix / role variants are not normalised.** `Jr.`, `Sr.`, `(Trustee)` and
  `Rev-Trust` vs the individual are not merged; some are true splits (trust vs person)
  and some are missed merges (the table above).
- **Exact identifiers are precise.** Addresses (same normalised address), courts (same
  court code) and dockets (same court + docket number) produced no false merges in the
  sample. Street-only addresses with no house number (`Point Of Woods Dr`,
  `Rear Central Ave`) group distinct parcels at street level; this is a source-data
  limitation recorded here, not counted as a false merge.

## Limits of this measurement

- The sample is 200 entities; the confidence intervals above are the honest range for
  the entity-level rates. Pairwise rates are dominated by large exact-identifier clusters
  (courts, addresses) and should be read beside the entity-level rates.
- Recall is measured against blocking candidates generated from the sampled entities;
  a missed merge that shares no blocking key with a sampled entity is not counted.
- The hand-check is a single-reviewer adjudication (this lane) with the rationale
  recorded per row; there is no independent second reviewer.
