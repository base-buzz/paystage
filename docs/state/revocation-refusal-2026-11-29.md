# Revoked-mandate refusal, end to end on Base Sepolia — 2026-11-29

Row #545. **Testnet only** (`eip155:84532`). No wallet was funded; the payer is the
provisioned `LOADGEN_KEY_1` (`0xC64A71E150Cd21EBC4b12695850bED6B067743Bc`, 29.992 USDC
at the start of the run, 0 ETH — the x402 facilitator paid the gas).

## What was proved

A real Sepolia wallet attempted a paid evaluation against a mandate whose stored record
is **revoked**. The hosted evaluator returned `do_not_pay`, with
`reason_codes: ["accept.mandate.revoked"]` and the serial in the prose reason. The
x402 fee for the evaluation settled on chain.

| item | value |
|---|---|
| mandate serial | `vch_gTKNWbbue_J3AI0UNvoKow` |
| signing key | `mandate-mint-local` (provisioned in `/work/.secrets/mandate.env`) |
| state before | `active` (GET `/v1/mandate/…` → `verdict_for_seller: trust`) |
| state after | `revoked` (GET → `verdict_for_seller: do_not_trust`) |
| revocation | `2026-11-29T20:51:29.643Z`, reason `operator offboarded the agent (row #545 revocation proof)` |
| payer | `0xC64A71E150Cd21EBC4b12695850bED6B067743Bc` |
| live API refusal (paid) | decision `do_not_pay`, `reason_codes: accept.mandate.revoked` |
| settlement tx (live API, source `dev-loadgen`) | `0x26f62cc7e5fc00bc7e5634ecc5ff24e2d79c6f9f73a30efb813dd21c361cb40d` |
| settlement tx (live API, legacy source label `synthetic`) | `0x9c40a2f5fd1d675121484546f43dad0d1c66353b61ec7e4e2f118aa03f70ba90` |
| settlement tx (local app, current code) | `0x3206096692e18dcfda1fb3ff58e17d141cd87bcb8f325402b8c18743003fc404` |

The refusal body from the live API, verbatim except for the command echoing:

```json
{
  "http": 200,
  "decision": "do_not_pay",
  "reason_codes": ["accept.mandate.revoked"],
  "reasons": [
    "mandate.revoked: hosted mandate record marks serial vch_gTKNWbbue_J3AI0UNvoKow revoked (checked 2026-11-29T20:56:32.753Z)"
  ],
  "failing_rules": ["accept.mandate.revoked"],
  "payment": {
    "success": true,
    "payer": "0xC64A71E150Cd21EBC4b12695850bED6B067743Bc",
    "transaction": "0x9c40a2f5fd1d675121484546f43dad0d1c66353b61ec7e4e2f118aa03f70ba90",
    "network": "eip155:84532"
  }
}
```

## Revocation was real, not a body-supplied claim

`POST /v1/mandate/:serial/revoke` on `sepolia.api.paystage.xyz` answers
`503 mandate_revoke_not_configured` (no store/token/key bound on that deployment), so the
revocation statement was created with `revoke()` from `@paystage/mandate` and written with
`revokeStoredMandate()` — the same function the route calls — against the shared
`public.mandates` table. The envelope was verified first against the same public key.

Statement (public; it is the signed object, not a key):

```json
{
  "v": 1,
  "serial": "vch_gTKNWbbue_J3AI0UNvoKow",
  "revoked_at": "2026-11-29T20:51:29.643Z",
  "reason": "operator offboarded the agent (row #545 revocation proof)",
  "kid": "mandate-mint-local",
  "signature": "KJwnj7sTgE7yfWerJlgr5UBRywBJLczpyMXl-7ffaEZ9uCXCHE4G3tZXKBaRgXdiwC9ZHBttujzpBahKfSUdEA"
}
```

The live API then read its own record and refused:

```
GET https://sepolia.api.paystage.xyz/v1/mandate/vch_gTKNWbbue_J3AI0UNvoKow
{"serial":"…","status":"revoked","…","verdict_for_seller":"do_not_trust", …}
```

The wallet request carried only the stored envelope (`mandate: { mandate: … }`), **not** a
revocation statement; the refusal comes from the hosted record, not from the caller.

## How to reproduce the run

```sh
# 1. key + shared database credentials, without printing either
/work/ops/bin/with-secret supabase node apps/hosted/scripts/revoked-mandate-refusal.mjs vch_gTKNWbbue_J3AI0UNvoKow
# (the committed script reads PAYSTAGE_E2E_KEY / PAYSTAGE_E2E_KEY_FILE; the run above
#  exported LOADGEN_KEY_1 into PAYSTAGE_E2E_KEY from /work/.secrets/loadgen.env)

# 2. the export the row asks about
curl -sS 'https://paystage.xyz/lab/refusals/export?from=2026-11-29&to=2026-11-29' \
  -o /tmp/paystage-refusals-2026-11-29.csv
grep -n '0x9c40a2f5fd1d675121484546f43dad0d1c66353b61ec7e4e2f118aa03f70ba90' /tmp/paystage-refusals-2026-11-29.csv
```

## The remainder at the first run (resolved at 22:50Z, below)

The export was fetched after every run. It has **no row** for any of the three settlement
tx hashes and no `accept.mandate.revoked` row. Two independent blockers, both outside this
row's writable scope:

1. **The shared events table rejects the current telemetry vocabulary.**
   `public.events` still carries `events_source_check`, which allows only
   `real | synthetic | test`:
   ```
   CHECK ((source = ANY (ARRAY['real'::text, 'synthetic'::text, 'test'::text])))
   ```
   The current `recordEvent` writes `dev-loadgen | our-probe | operator-agent |
   unknown-agent`, so a local run against the shared project is rejected with PostgREST
   `23514` (`telemetry_insert_rejected`) and no row is written. The fix is a migration to
   widen the check; **it was not hand-applied** (row constraint: do not hand-apply SQL
   migrations).

2. **The Sepolia deployment does not write events to the shared project.**
   Requests to `sepolia.api.paystage.xyz` at 20:52–20:56 produced no rows in
   `public.events`; the newest row is `2026-11-29T18:33:05Z` and carries
   `network = eip155:8453` (the mainnet deployment). Its `/health` reports telemetry
   `configured: true`, so it is writing somewhere else, or failing silently; the
   credentials for that target are not in the vault we have (`SUPABASE_URL` in
   `/work/.secrets` resolves to `dtfvyvhziduhkkazpblb.supabase.co`, the project the console
   export reads).

Until (1) is migrated **and** (2) is pointed at the same project, the run is real but the
export line does not exist. Do not insert the row by hand to make the export look complete:
that would be a fabricated audit trail.

## Closed: the refusal is in `/lab/refusals/export` — 2026-11-29T22:50Z

After the `events.source` migration was applied, the same script was replayed with the same
revoked serial (`vch_gTKNWbbue_J3AI0UNvoKow`) and the provisioned test key
(`LOADGEN_KEY_1` → `PAYSTAGE_E2E_KEY`), testnet only:

```sh
/work/ops/bin/with-secret LOADGEN_KEY_1 sh -c '
  export PAYSTAGE_E2E_KEY="$LOADGEN_KEY_1"
  exec /work/ops/bin/with-secret PAYSTAGE_PROVENANCE_KEY /work/ops/bin/with-secret supabase \
    node apps/hosted/scripts/revoked-mandate-refusal.mjs vch_gTKNWbbue_J3AI0UNvoKow'
```

Run output: HTTP 200, `decision: do_not_pay`,
`reason_codes: ["accept.mandate.revoked"]`, payment settled on `eip155:84532`
(tx `0x32b0f6449e1b75a831d90c020faedb0d62d254924d708a764d511661edd0bedb`).

Export fetched from `https://paystage.xyz/lab/refusals/export?from=2026-11-29&to=2026-11-30`
(535 lines, last two rows verbatim):

```csv
2026-11-29T22:50:16.717718+00:00,settled,not recorded,0xc64a71e150cd21ebc4b12695850bed6b067743bc,0.002,0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae,0x32b0f6449e1b75a831d90c020faedb0d62d254924d708a764d511661edd0bedb,dev-loadgen,evaluate_mcp_payment
2026-11-29T22:50:16.71947+00:00,do_not_pay,accept.mandate.revoked,0xc64a71e150cd21ebc4b12695850bed6b067743bc,,,,dev-loadgen,evaluate_mcp_payment
```

The two rows were also read back from `public.events` directly: the `settled` row carries
`network = eip155:84532`, `tx_hash = 0x32b0…0bedb`, `source = dev-loadgen`; the `do_not_pay`
row carries `reason_codes = ["accept.mandate.revoked"]` and the same payer and source.

### Correction to the earlier diagnosis

The earlier note above treated this as **two** blockers. It was **one**: the stale
`events_source_check` constraint. `sourceFromHeaders` maps `synthetic` to `dev-loadgen`
before insert (`apps/hosted/src/telemetry.ts:28`), so both the first run's `synthetic` label
and the current `dev-loadgen` label were rejected by the old constraint — and
`recordEvent` swallowed the error. The Sepolia deployment **does** write to the shared
project: `public.events` holds 273 `eip155:84532` rows, including a `settled` row at
`2026-11-29T17:26:20Z`, and this run wrote both its rows there. There was never a separate
telemetry target to point; no SQL was hand-applied and nothing was deployed for this replay.
