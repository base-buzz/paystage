-- public.events.mandate_serial — the join from a decision/settlement to the mandate (#1046)
--
-- APPLY THIS FILE BY HAND. It is deliberately not under supabase/migrations/: this repository forbids
-- tracked schema there (scripts/check-migrations-private.mjs enforces it). Apply it with the Supabase SQL
-- editor or `psql` against the project.
--
-- Apply order: apply this file **before** deploying the Worker build that writes the column. Until it
-- lands, telemetry keeps flowing because `mandate_serial` is on the DROPPABLE_FIELDS allowlist (it is
-- retried without the field), and the roll-up keeps printing its explicit "not computable" reason
-- rather than a spend total. Once the column exists, the same endpoint starts joining settled payments
-- to mandates and org units and drops that sentence on its own — no code change and no contract change.
--
-- The column is additive and nullable: every existing row keeps `null`, which the roll-up reads as "no
-- mandate carried". It is never backfilled from `payer`, `agent` or a nearest org unit — that would be
-- an attribution the payment never made.

alter table public.events
  add column if not exists mandate_serial text;

comment on column public.events.mandate_serial is
  'The mandate serial the evaluate call carried (#1046). Null means the call carried no mandate — never an empty string and never an inferred serial.';

-- The roll-up reads a tenant's attributed events ordered by id; spend/refusal windows read by time.
create index if not exists events_mandate_serial_ts
  on public.events (mandate_serial, ts);
