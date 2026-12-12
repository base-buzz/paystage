-- #992 — the drop-if answer: the property dimension is already in `loop.items.raw`, so the queue column is a view, not a new column.
--
-- `loop.items.raw` is the verbatim backlog block (see `bin/backlog-sync.mjs`: the import stores "the verbatim block and its position in
-- the file", and the export rebuilds `docs/backlog.md` from those blocks byte for byte). Every attributed row carries a
-- `· property: <domain>` line *inside* that block, so the property is recoverable with a regex over a column the store already has.
-- No `property` column and no backfill is needed for "which property does this row belong to".
--
-- This file defines the view; it is NOT applied by the #992 lane (that is a write to the loop schema, owned by the queue writer). When it
-- is applied, `/telemetry`'s per-property count can read `loop.item_properties` instead of the title-match proxy, and the API's
-- "a proxy until loop.items carries a property field" basis sentence can be replaced with "counted from loop.items.raw".
--
-- Two records use an alias rather than the domain: five rows wrote `the402pump-fun` (the page slug) and one wrote `the402pump.fun`.
-- `aliases:` in `docs/plan/properties/<domain>.md` is the declared alias set; the one slug form is normalised here so the view's key is the
-- canonical domain. A blank `property:` (one row today) stays null and is counted for no property, never guessed.

create or replace view loop.item_properties as
with extracted as (
  select
    row_id,
    title,
    state,
    closed_at,
    lower(nullif(substring(raw from '[·•-]\s*property:\s*([a-z0-9.-]+)'), '')) as written
  from loop.items
)
select
  row_id,
  title,
  state,
  closed_at,
  case written
    when 'the402pump-fun' then 'the402pump.fun'
    when 'paystage' then 'paystage.xyz'
    when 'vouchguard' then 'vouchguard.app'
    when 'intel402' then 'intel402.xyz'
    when 'mint402' then 'mint402.xyz'
    when 'sift402' then 'sift402.com'
    when 'the402pump' then 'the402pump.fun'
    else written
  end as property
from extracted;

-- The measured column reads:
--   select property, count(*) filter (where closed_at > now() - interval '30 days') as closed_30d
--     from loop.item_properties group by property;
