# RecordSeal licence-check register (Supabase)

Row #2167. The register is `public.recordseal_license_checks` in the PayStage Supabase
project (`dtfvyvhziduhkkazpblb`). It is the authority for the licence gate and the link
every API receipt names when it uses a source.

| Path | What |
|---|---|
| `002_license_checks.sql` | Table, constraints, indexes, RLS (enabled, no policy) and service-role-only grants. Hand-applied; nothing under `supabase/` is tracked. |
| `licence_checks.jsonl` | The register rows, one JSON object per line: one row per source/dataset/licence version. |
| `load-license-checks.mjs` | Applies `002_license_checks.sql` and upserts `licence_checks.jsonl` into Supabase in one transaction (idempotent). |
| `check-license-checks.mjs` | Offline validator; `--db` also verifies the live table, row parity, RLS and role privileges. |

## Rows (9)

Seven US rows copied from the RecordSeal US register (row #2177, `licence-records.jsonl`)
plus the two NZ practice rows locked in `docs/specs/recordseal-nz-practice.md`:

| licence_id | status | automated_access_verdict | terms URL + SHA-256 |
|---|---|---|---|
| `ny-property-assessment-rolls-openny-2026-12-30` | `staged_flagged_review` | `flagged_clause` | yes |
| `chicago-traffic-crashes-cot-2026-12-30` | `approved_for_staging` | `allowed` | yes |
| `courtlistener-dockets-pdm-2026-12-30` | `approved_for_staging` | `allowed` | yes |
| `openfda-food-enforcement-cc0-2026-12-30` | `approved_for_staging` | `allowed` | yes |
| `sec-edgar-submissions-usgov-2026-12-30` | `approved_for_staging` | `allowed_with_conditions` | yes |
| `ofac-sdn-usgov-2026-12-30` | `approved_for_staging` | `allowed` | yes |
| `ebrp-tax-roll-skipped-2026-12-30` | `skipped` | `forbidden` | yes |
| `mbie_nzbn_api-practice-2026-12-30` | `practice_only` | `unknown` | null (terms not read) |
| `mbie_companies_bulk-practice-2026-12-30` | `practice_only` | `unknown` | null (terms not read) |

- `terms_sha256` is the SHA-256 of the saved verbatim terms file recorded by register
  #2177; `terms_snapshot` holds the saved exact quote(s); `terms_file` points at the
  saved file under `apps/recordseal/register/` (row #2177).
- The two NZ practice rows are deliberately unverified (`terms_sha256` and `terms_url`
  null, permits null, status `practice_only`); they cannot produce a saleable receipt
  until the terms are read and the row is approved.
- No row is `approved`: the US rows are approved for staging only, so the blocking rule
  fails closed for a saleable receipt until the operator/panel approves a row.
- `automated_access_verdict` is one of `allowed`, `allowed_with_conditions`,
  `flagged_clause`, `forbidden`, `unknown`. The NY row carries the OPEN-NY automated-access
  clause (`flagged_clause`); SEC EDGAR allows scripted developer access with conditions;
  EBRP is forbidden and skipped.

## RLS and access

RLS is enabled with **no policy**; `revoke all ... from anon, authenticated, public` and
`grant select, insert, update, delete ... to service_role`. In the live project an anon
or authenticated `select` returns `permission denied for table recordseal_license_checks`;
the service role reads all 9 rows. The register is never publicly readable.

## Receipt link

The API receipt names the licence rows it used: `_provenance.licence_check.licence_row_ids`
is the deduped list of `licence_id` values from the contributing sources' compact
`licence_check` objects, and each `licence_check.sources[]` / `sources[].licence_check`
carries its `licence_id`. `licence_id` is the row's stable id (plan §6; NZ practice spec
§4), so a receipt joins to `public.recordseal_license_checks` by `licence_id`.

## Apply and verify

```sh
# apply + upsert rows (needs a DSN or SUPABASE_DB from the vault)
bin/with-secret SUPABASE_DB node apps/recordseal/sql/load-license-checks.mjs

# offline check
node apps/recordseal/sql/check-license-checks.mjs

# offline + live Supabase check
bin/with-secret SUPABASE_DB node apps/recordseal/sql/check-license-checks.mjs --db
```

`load-license-checks.mjs` uses `RECORDSEAL_LICENCE_DB_URL` / `SUPABASE_DB_URL` /
`DATABASE_URL` when set, otherwise `SUPABASE_DB` with the Supabase pooler host; no secret
is stored in or printed by the script.
