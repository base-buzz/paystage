-- board_verdicts — the verdict record for proof-of-measurement submissions (#1176).
--
-- Applied BY HAND, like the other files in this directory. This copy is the source of truth for the shape;
-- the app never executes DDL. Paste it into the private migration stream, not into a tracked `supabase/` tree
-- (`scripts/check-migrations-private.mjs` enforces that decision).
--
-- One row per unique claim hash. `claim_hash` is the SHA-256 of the canonical claim (kind, target, payee,
-- priceUsdc): the same claim submitted twice collides on the unique constraint and the endpoint returns the
-- existing verdict with `duplicate: true` and no second credit. That constraint is the whole replay defence;
-- no read-then-write check can race.
--
-- The row stores accepted/rejected, the check that decided (`check_id`: probe.challenge, probe.dead_host,
-- probe.payee_binding or probe.corrected_price), what the probe observed, the reject reason, and the bond's
-- recorded state (`released` on acceptance, `slashed` on rejection). It is NOT a payment path: no token or
-- USDC transfer is executed or recorded here — the bond is a commitment, and the slash is a verdict state.
--
-- Service role only. RLS on with no policy means anon/authenticated reads see zero rows; the board page reads
-- through the server-side service key.

create table if not exists public.board_verdicts (
  id          bigint generated always as identity primary key,
  claim_hash  text        not null,
  claim       jsonb       not null,
  evidence    jsonb       not null,
  bond        jsonb       not null,
  submitter   text        not null,
  verdict     text        not null check (verdict in ('accepted', 'rejected')),
  check_id    text        not null,
  observed    jsonb,
  reason      text,
  bond_status text        not null check (bond_status in ('released', 'slashed')),
  created_at  timestamptz not null default now(),
  constraint board_verdicts_claim_hash_key unique (claim_hash),
  constraint board_verdicts_rejected_reason check (
    verdict = 'accepted' or (reason is not null and length(btrim(reason)) > 0)
  ),
  constraint board_verdicts_bond_matches_verdict check (
    (verdict = 'accepted' and bond_status = 'released')
    or (verdict = 'rejected' and bond_status = 'slashed')
  )
);

comment on table public.board_verdicts is
  'Proof-of-measurement verdicts (#1176). One row per canonical claim; unique claim_hash prevents a repeat submission earning twice. No token or USDC moves in this path.';

alter table public.board_verdicts enable row level security;

-- Deliberately no policy. The service role bypasses RLS; every other role reads zero rows.
