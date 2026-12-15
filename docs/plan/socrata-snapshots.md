# #687 — snapshot the Socrata tier weekly, because history is the layer no licence can take away

## The premise, stated plainly

The alpha-manifest work found that most of the catalogued open datasets already answer a free,
unauthenticated JSON request through Socrata. Today's row is therefore **unownable**: anyone can
read it, with no key and no contract. What is not free is **what the row said last week and what
changed between**. A licence can grant the current value; it cannot grant a past value that the
portal no longer serves. That is the layer this row captures.

So the product is not the dataset. It is a **dated, hashed series of the dataset**, a diff between
consecutive captures, and the ability to say which capture a served record came from.

## The named set

Eight datasets on eight real Socrata hosts, each with a key field that is unique in the source
(checked with `count(*) = count(distinct key)` at capture). The manifest is the authority for the
row count and licence; the figures below are the **pre-capture probe of 2026-12-03**, not the
published record.

| dataset | host | `4x4` id | key | probe rows | licence published by metadata |
|---|---|---|---|---|---|
| Uncashed cheques | `data.ramseycountymn.gov` | `ea8s-irrm` | `payee_id` | 732 | Public Domain |
| Green Roofs | `data.sfgov.org` | `sfnk-6tdn` | `objectid` | 35 | ODC PDDL 1.0 |
| Housing Maintenance Code Violations | `data.cityofnewyork.us` | `wvxf-dwi5` | `violationid` | 11,498,658 | none published |
| Building Permits | `data.seattle.gov` | `76t5-zqzr` | `permitnum` | 194,564 | Public Domain |
| Business Entities in Colorado | `data.colorado.gov` | `4ykn-tg5h` | `entityid` | 3,147,347 | Public Domain |
| Crimes — 2001 to Present | `data.cityofchicago.org` | `ijzp-q8t2` | `id` | 8,691,568 | "See Terms of Use" |
| Listing of Active Businesses | `data.lacity.org` | `6rrh-rzua` | `location_account` | probe at capture | probe at capture |
| Health Care Provider Credential Data | `data.wa.gov` | `qxh8-f4bd` | `credentialnumber` | probe at capture | probe at capture |

**Names are product classes (#724).** The product is **unclaimed property**; the three list classes are
**escheated property**, **uncashed cheques** and **name lookup**, each with its own definition in
`apps/console/src/lib/product-names.json`. Ramsey's `ea8s-irrm` is an **uncashed-cheques** list, not the
state-held escheated-property file, so it is named that way in the manifest and on `/history`. The slug
`ramsey-unclaimed-money` is retained only because it names the committed snapshot files and their hashes.
`scripts/check-dataset-names.mjs` re-classifies this dataset from `docs/state/municipal-socrata-scan.json`
(#723) and fails if a page calls it unclaimed property.

A dataset that refuses, times out or changes key shape is **recorded and skipped**, never retried
behind a block and never replaced with invented rows. LA and WA enter only if the capture probe
confirms the key is unique; otherwise the manifest names the refusal and the set is six.

## Licence admission (#1265)

**A dataset is admitted only when its `licenseId` is on the written allowlist**
(`docs/state/licence-allowlist.json`), and the allowlist names its source for every id. The field is
read from the portal's own `/api/views/{id}.json` metadata at capture; the human-readable
`license.name` and `termsLink` are display metadata only.

- **`SEE_TERMS_OF_USE` is refused** — it is a pointer to a terms page, not a licence — and is
  reported as **"licence not stated"**. No terms page is fetched or read.
- **An absent licence field is refused** and reported the same way: **"licence not stated"**.
- A `licenseId` outside the allowlist is refused as "licence not on the allowlist".

Of the 2026-12-03 probe set, six datasets carry an admitted id (`PUBLIC_DOMAIN`, `PDDL`, `CC0_10`);
`nyc-housing-violations` has no `licenseId` and `chicago-crimes` carries `SEE_TERMS_OF_USE`, so both
are refused as **"licence not stated"** and are listed in the manifest's `refused` array rather than
its admitted `datasets`. Their earlier raw snapshot files remain on disk as evidence of the
pre-rule capture; they are not served or projected. The guard (`scripts/check-socrata-snapshots.mjs`)
and `scripts/check-licence-allowlist.mjs` fail if a non-allowlisted id enters the admitted set.

## Why history, and not the current row

- A Socrata resource endpoint (`/resource/<id>.json`) answers **the table as it is now**. It does
  not keep a version for us, and a portal can revise, remove or re-key rows without telling anyone.
- A licence to redistribute today's value does not survive a source change. The snapshot series is
  the part that is ours because we wrote the dates and hashes down.
- The diff is therefore a **change record, not a truth claim**. "This row changed" describes the two
  captures; it does not say the source was wrong either time. The page copy says exactly that.

## Where the snapshot and its hash live

```
docs/state/socrata-snapshots.json                  the manifest (dataset, date, row counts, hash, exact API URL)
docs/state/socrata/<dataset-slug>/<YYYY-MM-DD>.json  the dated raw rows + their content hash
docs/state/socrata/<dataset-slug>/<YYYY-MM-DD>.diff.json  added/removed/changed vs the previous capture
apps/console/src/lib/socrata-history.generated.json  the page projection, generated from the manifest
```

`<YYYY-MM-DD>.json` is the raw capture:

```json
{
  "snapshotId": "ramsey-unclaimed-money@2026-12-03",
  "dataset": "ramsey-unclaimed-money",
  "domain": "data.ramseycountymn.gov",
  "resourceId": "ea8s-irrm",
  "keyField": "payee_id",
  "capturedAt": "2026-12-03T…Z",
  "sourceRowCount": 732,
  "capturedRows": 250,
  "rows": [ … ]
}
```

- `contentHash` is **sha256 over the canonical serialisation of `rows`** (keys sorted recursively,
  no whitespace ambiguity). It is stored in the file and repeated in the manifest, so a byte change
  to the rows is detectable without trusting the file's own metadata. It is **not** a signature:
  it proves the bytes we published are the bytes we hashed, not that the portal told the truth.
- `snapshotId` is `<slug>@<date>`. The date is the capture date (UTC), not the source's
  `rowsUpdatedAt`, because we capture when we capture and record the source timestamp beside it.

## The cap, and why it is stated

A full dump is not committed. Each capture keeps the first **250 rows ordered by the key field**
(the exact `$order` and `$limit` are in the API URL in the manifest). The source's **full** row
count comes from its own `$select=count(*)`, so the manifest can say `250 of 11,498,658` and no one
can mistake the fixture for the dataset. A diff on a capped window detects changes **inside the
window**; a row leaving the window is recorded as an exit from the window, not a deletion from the
portal. The page and manifest state the cap.

## The diff

Two snapshots are required before a diff means anything.

- First capture: `diff.status = "baseline"`, `added = removed = changed = 0`, and a note saying the
  diff is empty until the next capture. **No second snapshot is seeded.**
- From the second capture: join on the dataset's key field.
  - in the new snapshot only → **added**
  - in the earlier snapshot only → **removed from the window**
  - present in both, canonical row bytes differ → **changed** (the changed field names and old/new
    values are kept, so the diff can be read, not just counted)

## How a served record resolves to one snapshot

`resolveRecord(manifest, { dataset, key, date })`:

1. take the dataset's snapshots with `snapshotId` date **on or before** `date`, newest first;
2. in that snapshot, find the row whose key equals `key`;
3. return `{ found, snapshotId, date, contentHash, file, row }` — or `before_first_snapshot` when
   the date precedes the first capture, or `not_in_snapshot` when that capture did not contain it.

This is the point of the row: a record shown to a buyer is never "from the dataset"; it is from a
named, dated, hashed snapshot, and the same key can be resolved at an earlier date to see what it
said then.

## The page

`/history` renders the generated projection and states:

- the **history window** (first capture date → latest capture date, number of captures);
- that a change is what the history shows, **not** a claim about the source's accuracy;
- the row cap and the full source count, so a fixture is never passed off as a full dataset.

## Weekly capture

- `bin/socrata-snapshot.mjs --capture` is the fetcher; it is a script, not a package dependency and
  not something a request path imports. No key, no paid API, one bounded GET per dataset plus the
  count and metadata calls, identifying user agent, 60 s timeout.
- `.github/workflows/socrata-weekly.yml` runs it on a weekly cron and opens a PR with only the new
  snapshot files and manifest that the push-holding session merges. It never pushes `main`.
- `--check` is offline and is wired into `ci-local`; `scripts/socrata-snapshots.test.mjs` uses two
  tiny fixtures and no network.

## Honest blockers, named in advance

1. **Only one capture exists today.** The diff is `baseline` and the page says so. A truthful
   empty diff is the deliverable; a fake second snapshot is not.
2. **A capped window is not the whole dataset.** Changes outside the 250-row window are invisible.
3. **Some portals publish no licence statement.** That is refused as `licence not stated` under
   #1265, not inferred from "open data" language.
4. **Socrata can change a resource's schema or revoke it.** A capture that fails is recorded; the
   series continues from the last successful date, with the gap visible in the manifest.
