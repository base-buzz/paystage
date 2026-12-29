# #1894 — decide payeeMode from the accept, not the row-level payee list (ops patch)

This is the #1894 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in
the paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher
created `/work/.wt/paystage-1894`, while the code the row names
(`bin/lib/census-payee-verification.mjs`, `bin/check-census-payee-verification.mjs`, the census
state files) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`. The patch is
the durable delivery (same convention as `patches/1701-lane-collect-mid-work/` and
`patches/1167-backlog-filed-at/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `loop.backlog_rows` #1894 (subjects: R835) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `1c2099e63` in the scratch clone of the ops repo; re-verified applying cleanly to `160deac9f` on 2026-12-25 and to `6ed96ae09` and `91d743d2f` on 2026-12-26 (`git am` clean; `node --test test/census-payee-verification.test.mjs` → 12 pass, 0 fail; `node bin/check-census-payee-verification.mjs` → exit 0) |
| Patch | `patches/1894-per-accept-payee-mode/per-accept-payee-mode.patch` (`git format-patch` mbox) |
| Row state before delivery | `taken`, labelled `repo=paystage` |
| Findings | `/work/.wt/ops-run/docs/research/r835-no-other-host-rotates-a-non-evm-accept.md` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/1894-per-accept-payee-mode origin/main
git am /work/.wt/paystage-1894/patches/1894-per-accept-payee-mode/per-accept-payee-mode.patch
node --test test/census-payee-verification.test.mjs
```

Then relabel row #1894 to `repo = ops` and propose the ops commit against #1894. A lane cannot
relabel its own row.

## What it fixes

`summarizeRepeat()` in `bin/lib/census-payee-verification.mjs` decided the host-level
`perRequest` flag from the row-level payee list:

```js
perRequest: list.length >= 2 && all402 && payees.length > 1,
```

`api.gaents.com` answers the same POST with a stable EVM payee
(`0xdc2F6ADd…`) and a fresh 34-char base58 BSV P2PKH address on every request. Its row-level
`payees` field carries only the EVM accept, so `payees.length` was 1 and the host summarized as
**stable** even though the `bsv:mainnet` accept rotated 4 ways across 4 POSTs. The guard counted
`distinctEvmPayees`, so it never saw the rotation.

The patch:

1. makes `perRequest` true when any explicit accept rotates (`perRequestAccepts.length > 0`), not
   only when the row-level payee list has more than one entry;
2. folds payees seen only inside `accepts` into the host's payee families, so
   `distinctNonEvmPayees` (and the display note) counts the BSV accept instead of 0;
3. leaves the existing per-accept classification (`accepts[]`, network × payee, `payeeAccepts`
   on the census host) as the unit that flags the BSV accept `per-request`.

The guard already fails a host whose rotating accept is not recorded in `payeeMode` /
`payeeAccepts`, so the accept-level classification now has a host-level `perRequest` that agrees
with it.

## Fixture and tests

`test/fixtures/census-payee-verification/repeat-gaents-non-evm.json` is the gaents pair with
row-level `payees` carrying only the EVM accept. Two new tests assert:

1. `summarizeRepeat()` marks the host per-request, the EVM accept stable (1 payee) and the
   `bsv:mainnet` accept `per-request` with 4 sampled payees, and counts 1 EVM + 4 non-EVM payees;
2. `verifyPayeeVerification()` records `payeeMode: "mixed"` with `bsv:mainnet` per-request, and
   fails the guard (exit 1) when that `payeeMode` is unset, naming the 5 distinct payees and the
   missing explicit mode.

```sh
node --test test/census-payee-verification.test.mjs   # 12 pass, 0 fail
node bin/check-census-payee-verification.mjs           # exit 0
```

The full test needs the git-ignored `docs/state/host-census-2026-12-15.json` and
`docs/state/payee-collection.json` materialised in the checkout (the ops state plane); without them
`check-census-payee-verification` exits 2 on a missing input, which is an environment gap, not a
regression.

## Why the row was filed against paystage

R835's "what to build" named the ops guard path but the filing defaulted to paystage; the
`docs/backlog.md` row block has no `· repo: ops` line. The row should be relabelled `ops` so the
next attempt dispatches an ops worktree.
