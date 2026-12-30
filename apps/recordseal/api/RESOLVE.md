# RecordSeal entity resolution (staged sample)

`src/resolve.js` builds the local entity graph for the staged US sample and answers
graph queries. It is plain ES modules with no dependencies and no network or database
writes; the Worker, the CLI script and the tests share it.

## Rules

- **Exact identifier first.** One `(scheme, value, jurisdiction)` maps to at most one
  entity. The staged adapters use:
  - NY property: `ny_swis_print_key` (`swis_code-print_key_code`), `ny_address`;
  - Chicago traffic: `chicago_crash_record_id`, `idot_control_no`, `chicago_address`;
  - CourtListener dockets: `courtlistener_docket_id`, `courtlistener_docket_number`
    (court-prefixed), `courtlistener_docket_number_core`, `pacer_case_id`,
    `courtlistener_court`.
- **Ambiguous identifiers never merge.** If the same identifier value appears on
  conflicting records (the staged slice has cross-court `pacer_case_id` collisions),
  the exact mapping is removed, the entities stay separate, and a candidate edge
  (`status: "candidate"`, `target_entity_id: null`, `match_method: "ambiguous_identifier"`)
  records the conflict.
- **Aliases** hold spelling/filing variants with `source_id`, `raw_record_id` and
  `confidence` (for example the NY owner `CTHoffman, L.P.` variants and CourtListener
  short case names).
- **Edges** carry `match_method`, `match_confidence`, `coverage_limitation` and a
  mandatory `raw_record_id`. Every raw record names its `licence_record_id`; graph
  construction refuses a raw record with a missing or source-mismatched licence row.
- **Unresolved candidates stay separate.** `answerGraphQuery` returns resolved `edges`
  and unresolved `candidates` in separate arrays; a candidate never has a target entity.

## Staged sample

The committed fixture `tests/fixtures/resolve/` is a subset of the three staged US
slices (NY property assessment, Chicago traffic crashes, CourtListener dockets) with
the SHA-256 of each exact CSV line and the matching licence rows from the US register.
`manifest.json` records the source slice hashes and selected line numbers.

Run against the fixture:

```sh
cd apps/recordseal/api
node scripts/resolve-sample.mjs
```

Run against the full staged slices on the warehouse:

```sh
node scripts/resolve-sample.mjs --staged-dir /srv/warehouse/datasets/recordseal/raw
```

Both print the graph summary, run `validateGraphTraceability` (every edge and candidate
names a raw record and a licence row), and print sample graph answers. The tests are in
`tests/resolve.test.mjs` and run with the rest of the API suite (`npm test`).
