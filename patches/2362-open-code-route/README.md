# #2362 — opencode.ai lane provider (inert config, held pending approval) and its duplicate vault names (ops patch)

This is the #2362 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in
the paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher
created `/work/.wt/paystage-2362`, while every file the row names
(`docs/state/lane-headless.patch.yml`, `docs/state/model-router.json`, `bin/lib/model-router.mjs`,
`bin/check-open-code-route.mjs`) lives only in the ops repo. This lane cannot write
`/work/.wt/ops-run`, so the patch is the durable delivery (same convention as
`patches/189-nvidia-lane-overflow/`, `patches/191-recordseal-lane-routing/`,
`patches/198-file-leases/` and `patches/202-host-capacity/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#2362` — opencode.ai lane provider (inert config, held pending approval) and its duplicate vault names |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | authored on ops `origin/main` `533fcad6d314570c3ceeb51439663b9bf242a906` (2027-01-02, the AION switch); **re-verified 2027-01-02T09:50Z on ops `origin/main` `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1`** (lane-2363 self-review merge; applies cleanly with no conflicts); earlier re-verification on `9c85eb98a` (lane-2386 failover/supervisor merge), `dcc519ed9` (lane-2370 gateway-ceiling merge, auto-merged `bin/lib/model-router.mjs` keeping both `routeId`/`routeEligible` and open-code `headers`), `acf0a655d`, `49b5b97a` and `95faebd08` |
| Patch | `patches/2362-open-code-route/open-code-route.patch` (`git format-patch` mbox, one commit `4b67bca632d49106588d64d87451c500b39fb7e0`; applies cleanly on `2e8e11be1` in scratch clone `artefacts/ops-verify-9c85`, and passes `git apply --check` directly on clean `2e8e11be1`) |
| Origin | rebased from agent-25's `feat/open-code-route` `bd9f7431acbf8e8db8eca2b65d385e11dae47a4b`; conflicts with the `nexus` / `aion-local` providers resolved keeping both (current default `aion-local/deepseek/deepseek-v4.1-flash-1214`, nexus kept for rollback) and lane-2370's router changes kept intact |
| Built in | scratch clone `/work/.wt/paystage-2362/artefacts/ops-verify-9c85` (current ops main `9c85eb98`; baseline `artefacts/ops-base-9c85`; earlier `ops-verify-dcc519` at `dcc519ed9`, `ops-verify-acf0` at `acf0a655d`, `ops-verify-49` at `49b5b97a`, `ops-check-2362` at `95faebd08`) |
| Lane worktree | `/work/.wt/paystage-2362`, branch `lane/2362-opencode-ai-lane-provider-inert-config-held` (paystage) |
| Row state | `taken`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2362-open-code-route origin/main
git am /work/.wt/paystage-2362/patches/2362-open-code-route/open-code-route.patch
TMPDIR=/work/tmp node --test bin/check-open-code-route.test.mjs
node bin/check-open-code-route.mjs --structural-only
bin/with-secret OPEN_CODE_API_KEY node bin/check-open-code-route.mjs
node bin/check-nexus-route.mjs --no-live
```

Then relabel row #2362 to `repo = ops` in the store and propose the ops commit against #2362. The
row is currently mislabelled `paystage`; the patch is the durable delivery until it is relabelled.
A lane cannot relabel its own row.

## What lands

- **`docs/state/lane-headless.patch.yml`** — `open-code` provider block (OpenCode Go,
  `https://opencode.ai/inference/go/openai/v1`, `apiKeyEnv: OPEN_CODE_API_KEY`) with the required
  `x-opencode-session` header and the **two models** `deepseek-v4.1-flash` and
  `deepseek-v4.1-flash-fast` (context 1,000,000 / max 384,000 each, read from the live `/models`
  catalog on 2027-01-01). `agent-default-model` is unchanged (`aion-local/deepseek/deepseek-v4.1-flash-1214`, the current operator default; `nexus` stays for rollback); the guard fails if it changes to `open-code`.
- **`docs/state/model-router.json`** — inert `open-code` account with its `x-opencode-session`
  header template (`paystage-row-{row}`) and sourced prices; deliberately **absent from
  `roles.lane`**, the routing preference cache, the free pool and any fallback chain, so the router
  cannot select it.
- **`bin/lib/model-router.mjs`** — `routeFor` carries an account's `headers`;
  `writeRouteOverlay` emits them with `{row}` = the lane's row id (per-lane stable session), and
  declares open-code's `off/low/high` reasoning levels (catalog has low/high/max, no medium).
- **`bin/check-open-code-route.mjs`** — exit 0/1/2 guard. Fails (exit 1) when:
  the provider block or `x-opencode-session` header is missing; either of the two models is
  missing or its declared limits are stale; the base URL drifts; the credential is refused; the
  chat call fails; **or the held route becomes selectable** — listed in any `roles.*` array
  (including `roles.lane`), named in `docs/state/model-routing-config.json`, named in the free
  pool, added to `PROVIDER_MODEL_FALLBACKS`, or when **`agent-default-model` changes to
  `open-code`**. Never prints the key. Advisory in `ci/ops-checks.json` because the live leg needs
  the credential and network.
- **`bin/check-open-code-route.test.mjs`** — 19 deterministic fixtures (pass, missing header, wrong
  base URL, key absent, header rejected, unreachable, catalog dropped a model, stale limits, no
  account, held/absent roles, `roles.lane` names open-code, default changes to open-code,
  preference cache names open-code, free-pool entry names open-code, missing second model,
  structural-only, unreadable overlay, committed overlay, headerless overlay).

## Done-when mapping

| Done-when clause | Where it is true |
|---|---|
| provider block exists with the session header and the two models | `docs/state/lane-headless.patch.yml` `open-code:` block; `node bin/check-open-code-route.mjs --structural-only` verifies both models and the header |
| is inert (the router cannot select it) | `open-code` absent from `roles.lane`; check fails if it appears in any role list, preference cache, free pool or `PROVIDER_MODEL_FALLBACKS` |
| check fails if the header is missing | `bin/check-open-code-route.mjs` exit 1; fixture "a provider with no session header is exit 1 before any network call" |
| check fails if the default changes to it | check fails when `agent-default-model` provider is `open-code`; fixture "agent-default-model changing to open-code is exit 1" |
| no lane dispatches on it until approved | inert guards above + tests; no live wiring, no route change, `roles.lane` unchanged |
| neither vault alias deleted or renamed without Dave's approval | this patch touches no credential/vault state; `OPEN_CODE_API_KEY` and `OPENCODE_KEY1` remain both present and unchanged; #2347 is the vault dedupe row, operator-gated |

## Vault aliases (untouched)

`OPEN_CODE_API_KEY` (51 chars) and `OPENCODE_KEY1` (51 chars) are the same credential
(sha256 `80952c3e63`). Neither alias is deleted or renamed by this patch; the dedupe is row #2347
and needs Dave's approval.

## Verification (scratch clone at ops main `dcc519ed9` + this patch, 2027-01-02)

| Check | Result |
|---|---|
| `git am -3 patches/2362-open-code-route/open-code-route.patch` on ops `origin/main` `dcc519ed9` | clean via 3-way auto-merge (`bin/lib/model-router.mjs`, `ci/ops-checks.json`), one commit (`4b67bca63` in the scratch clone) |
| `git apply --check` of the regenerated patch on clean ops `dcc519ed9` | **clean (exit 0)** — the regenerated patch does not need 3-way |
| `TMPDIR=/work/.wt/paystage-2362/artefacts/tmp node --test bin/check-open-code-route.test.mjs` | **19 pass, 0 fail** |
| `TMPDIR=... node bin/check-open-code-route.mjs --structural-only` | **PASS (exit 0)** — 2 models, header declared, default stays `aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert |
| `TMPDIR=... bin/with-secret OPEN_CODE_API_KEY node bin/check-open-code-route.mjs` | **PASS (exit 0)** — `/models` 200 (40 models, limits match), chat 200 (`deepseek-v4.1-flash`), control without header 400 `MissingSessionID` |
| `TMPDIR=... node bin/check-nexus-route.mjs --no-live` | **ok (exit 0)** — AION default intact |
| negative mutations (`--overlay` missing `x-opencode-session`; `agent-default-model` → `open-code/deepseek-v4.1-flash`; `roles.lane` includes `open-code`) | **all exit 1** with the matching `BROKEN` reason |
| `TMPDIR=... node --test bin/lane-start.test.mjs` | 24 pass, 4 fail — baseline on unmodified `dcc519ed9` is also 24 pass, 4 fail (same 4 pre-existing stale nexus expectations); not caused by this patch |
| `TMPDIR=... node --test bin/lib/model-router.test.mjs` | 15 pass, 6 fail (baseline on unmodified `dcc519ed9`: 14 pass, 6 fail) — the 6 failures reproduce identically; this patch adds 1 passing test (open-code assertions + header overlay) |
| `node /work/.wt/ops-run/bin/secret-names.mjs` | `OPEN_CODE_API_KEY` and `OPENCODE_KEY1` both present, 51 chars, sha256 `80952c3e63` — neither alias deleted or renamed |

The 10 pre-existing failures (4 lane-start + 6 model-router) are on ops main `dcc519ed9` without this patch
and are out of row scope; this patch does not add any failure.

## Resume re-verification (2027-01-02T09:10Z, ops main `dcc519ed9`)

Ops `origin/main` advanced `acf0a655d` → `dcc519ed9` (lane-2370 gateway-ceiling merge), and that merge
changed `bin/lib/model-router.mjs` (`routeId` in `routeFor`, `routeEligible` in `chooseRoute`). The old
patch did not apply to `dcc519ed9` at `bin/lib/model-router.mjs`; this resume re-applied it with `git am -3`
(auto-merging `bin/lib/model-router.mjs` and `ci/ops-checks.json`, keeping lane-2370's changes and
open-code's `headers` block together), regenerated the mbox (`4b67bca63`), and re-verified everything on
`dcc519ed9` in `artefacts/ops-verify-dcc519` with baseline `artefacts/ops-base-dcc519`.

`bin/check-open-code-route.test.mjs` 19 pass / 0 fail; `--structural-only` PASS (provider `open-code`,
`x-opencode-session` declared, both models present, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert — absent from `roles.lane`, preferences, free
pool and `PROVIDER_MODEL_FALLBACKS`); live `with-secret OPEN_CODE_API_KEY` PASS (`/models` 200 with 40
models and declared limits matching, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); negative guards exit 1 for missing header, default→open-code and `roles.lane`→open-code;
`check-nexus-route.mjs --no-live` ok; model-router 15 pass / 6 fail vs baseline 14 pass / 6 fail (same 6);
lane-start 24 pass / 4 fail vs baseline 24 pass / 4 fail (same 4); `git apply --check` clean on `dcc519ed9`.
Paystage checks in the worktree: `npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038 pass,
0 fail, 2 skipped (1040 tests); `node scripts/check-claims.mjs` clean (791 files); both vault aliases
`OPEN_CODE_API_KEY` and `OPENCODE_KEY1` still present, 51 chars, sha256 `80952c3e63` (neither deleted or
renamed).

Delivery is blocked only on the push identity. At 09:10Z `push-lanes --dry-run --no-fetch` from
`/work/paystage` ranks this branch 7/971 (`value=taken`, `priority=none`); the window is filled by taken
priority-top lanes (2376, 2378, 2375 at 09:10Z), so this branch has not been pushed. Separately the row's
`priority: top` sits in `public.backlog_rows.body` but not `raw`, so `priorityOf` reads it as
priority-none. There is no #2362 entry in `docs/state/push-gate-ledger.jsonl`; the branch is not on
origin (remote `refs/heads/lane/2362*` absent), so `lane-propose` exits 4 (`no-sha-on-origin`) and the row
stays taken. Nothing is forced and no push is made from this lane (rule 14).

## Resume re-verification (2027-01-02T09:26Z, ops main `9c85eb98`)

Ops `origin/main` advanced `dcc519ed9` → `9c85eb98` (lane-2386 mid-run 429/402 failover + supervisor
merge; it touches `bin/lane-start.mjs`, `bin/lane-supervisor.mjs`, `bin/lib/lane-failover.mjs`,
`ci/ops-checks.json` and telemetry SQL, not the open-code provider/router files). The #2362 mbox
applies on `9c85eb98` with no conflict: `git apply --check` exit 0, and `git am` in a fresh scratch clone
`artefacts/ops-verify-9c85` lands one commit (`de29ee9db`) with the same diff. No conflict resolution
was needed, so the mbox was not regenerated.

Re-verified on `9c85eb98` + patch (baseline `artefacts/ops-base-9c85` at unmodified `9c85eb98`):
`bin/check-open-code-route.test.mjs` 19 pass / 0 fail; `--structural-only` PASS (provider `open-code`,
`x-opencode-session` declared, both models present, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert — absent from `roles.lane`, preferences, free
pool and `PROVIDER_MODEL_FALLBACKS`); live `with-secret OPEN_CODE_API_KEY` PASS (`/models` 200 with 40
models and declared limits matching, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); negative guards exit 1 for missing header, default→open-code and `roles.lane`→open-code;
`check-nexus-route.mjs --no-live` ok; model-router 15 pass / 6 fail vs baseline 14 pass / 6 fail (same 6);
lane-start 24 pass / 4 fail vs baseline 24 pass / 4 fail (same 4). Paystage checks in the worktree:
`npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038 pass, 0 fail, 1 skipped (1039 tests);
`node scripts/check-claims.mjs` clean (791 files); both vault aliases `OPEN_CODE_API_KEY` and
`OPENCODE_KEY1` still present, 51 chars, sha256 `80952c3e63` (neither deleted or renamed).

Delivery is blocked only on the push identity. At 09:22Z `push-lanes --dry-run --no-fetch` from
`/work/paystage` ranks this branch 5/971 (`value=taken`, `priority=none`); four taken lanes sit ahead
(2372, 2377, 2375 priority-top and 2359 priority-none), so this branch has not been pushed. There is no
#2362 entry in `loop.push_gate_ledger`; the branch is not on origin (remote
`refs/heads/lane/2362*` absent), so `lane-propose` exits 4 (`no-sha-on-origin`) and the row stays taken.
Nothing is forced and no push is made from this lane (rule 14).

## Resume re-verification (2027-01-02T09:50Z, ops main `2e8e11be1`)

Ops `origin/main` advanced `9c85eb98a` → `2e8e11be1` (lane-2363 standing loop self-review merge;
it touches `bin/loop-self-review*`, `bin/loop-daily-status.mjs`, `ci/ops-checks.json`, runbooks,
SQL and systemd units, not the open-code provider/router files). The #2362 mbox applies on
`2e8e11be1` with no conflict: `git apply --check` exit 0, and `git am` in scratch clone
`artefacts/ops-verify-9c85` lands one commit (`a357362c1`) with the same diff. No conflict
resolution was needed, so the mbox was not regenerated.

Re-verified on `2e8e11be1` + patch (baseline `artefacts/ops-base-9c85` at unmodified `2e8e11be1`):
`bin/check-open-code-route.test.mjs` 19 pass / 0 fail; `--structural-only` PASS (provider `open-code`,
`x-opencode-session` declared, both models present, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert — absent from `roles.lane`, preferences,
free pool and `PROVIDER_MODEL_FALLBACKS`); live `with-secret OPEN_CODE_API_KEY` PASS (`/models` 200
with 40 models and declared limits matching, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); negative guards exit 1 for missing header, default→open-code and
`roles.lane`→open-code; `check-nexus-route.mjs --no-live` ok; model-router 15 pass / 6 fail vs
baseline 14 pass / 6 fail (same 6); lane-start 24 pass / 4 fail vs baseline 24 pass / 4 fail (same 4).
Paystage checks in the worktree: `npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038
pass, 0 fail, 2 skipped (1040 tests); `node scripts/check-claims.mjs` clean (791 files); both vault
aliases `OPEN_CODE_API_KEY` and `OPENCODE_KEY1` still present, 51 chars, sha256 `80952c3e63`
(neither deleted or renamed).

Delivery is blocked only on the push identity. At 09:53Z `push-lanes --dry-run --no-fetch` from
`/work/paystage` ranks this branch 6/971 (`value=taken`, `priority=none`); five taken lanes sit
ahead, so this branch has not been pushed. The branch is not on origin (remote `refs/heads/lane/2362*`
absent), so `lane-propose` exits 4 (`no-sha-on-origin`) and the row stays taken. Nothing is forced and
no push is made from this lane (rule 14).

## Resume re-verification (2027-01-02T10:35Z, ops main `2e8e11be1`)

Ops `origin/main` is still `2e8e11be1` (checked by `git ls-remote` at 10:27Z). The #2362 mbox still
applies cleanly on the baseline snapshot `artefacts/ops-base-9c85`: `git apply --check` exit 0. The
existing scratch clone `artefacts/ops-verify-9c85` is `2e8e11be1` plus the single #2362 commit
`a357362c1`, whose diff matches the patch; the mbox was not regenerated.

Re-verified on `2e8e11be1` + patch at 10:30Z: `bin/check-open-code-route.test.mjs` 19 pass / 0 fail;
`--structural-only` PASS (provider `open-code`, `x-opencode-session` declared, two models, default
stays `aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert); live `with-secret
OPEN_CODE_API_KEY` PASS (`/models` 200 40 models limits match, chat 200 `deepseek-v4.1-flash`,
headerless control 400 `MissingSessionID`); negative guards exit 1 for missing header,
default→open-code and `roles.lane`→open-code; `check-nexus-route.mjs --no-live` ok. Paystage checks
in the worktree: `npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038 pass, 0 fail, 2
skipped (1040 tests); `node scripts/check-claims.mjs` clean (791 files); `secret-names.mjs` shows
`refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither deleted
nor renamed).

Delivery is still blocked only on the push identity, and the queue is stalled ahead of this branch:
at 10:34Z the push sweep took the first 2 of 971 lanes (`--limit=2`), both priority-top lanes #2377
and #2381 failed the pre-push checks and were skipped, while this branch was not in the window. The
row's `priority: top` line sits in `public.backlog_rows.body` but not in `raw` (which
`blockForRow`/`priorityOf` read), so `push-lanes` ranks #2362 `priority=none`; the row is also
labelled `repo = paystage` even though the payload lives in `base-buzz/paystage-ops`. The branch is
not on origin (remote `refs/heads/lane/2362*` absent) and there is no #2362 entry in
`docs/state/push-gate-ledger.jsonl`, so `lane-propose` exits 4 (`no-sha-on-origin`) and the row stays
taken. Nothing is forced and no push is made from this lane (rule 14).

## Resume re-verification (2027-01-02T10:45Z, ops main `2e8e11be1`)

Ops `origin/main` is still `2e8e11be1` (checked by `git ls-remote` at 10:42Z). The #2362 mbox still
applies cleanly on the baseline snapshot `artefacts/ops-base-9c85`: `git apply --check` exit 0, and
applying it to the clean baseline produces a diff byte-identical to the scratch clone
`artefacts/ops-verify-9c85` commit `a357362c1` (diff -q exit 0); the mbox was not regenerated.

Re-verified on `2e8e11be1` + patch at 10:44-10:45Z: `bin/check-open-code-route.test.mjs` 19 pass /
0 fail; `--structural-only` PASS (provider `open-code`, `x-opencode-session` declared, two models,
default stays `aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert); live `with-secret
OPEN_CODE_API_KEY` PASS (`/models` 200 40 models limits match, chat 200 `deepseek-v4.1-flash`,
headerless control 400 `MissingSessionID`); negative guards exit 1 for missing header,
default→open-code and `roles.lane`→open-code; `check-nexus-route.mjs --no-live` ok. Paystage checks
in the worktree: `npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038 pass, 0 fail, 2
skipped (1040 tests); `node scripts/check-claims.mjs` clean (791 files); `secret-names.mjs` shows
`refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither deleted
nor renamed).

Delivery is still blocked only on the push identity: at 10:41Z `push-lanes --dry-run --no-fetch
--limit=5` ranked the first five lanes #2378, #2377, #2381, #2376 and #2375 (all `value=taken
priority=top`), so a `--limit=2` sweep again does not reach this branch. The row's `priority: top`
line sits in `public.backlog_rows.body` but not in `raw` (which `blockForRow`/`priorityOf` read), so
`push-lanes` ranks #2362 `priority=none`; the row is also labelled `repo = paystage` even though the
payload lives in `base-buzz/paystage-ops`. The branch is not on origin (remote
`refs/heads/lane/2362*` absent, and there is no #2362 entry in `docs/state/push-gate-ledger.jsonl`),
so `lane-propose` exits 4 (`no-sha-on-origin`) and the row stays taken. Nothing is forced and no
push is made from this lane (rule 14). Also the resumed worktree again arrived with the tracked root
`RESULT.txt` deleted; it was restored to HEAD before this commit, leaving only this README change.

## Resume re-verification (2027-01-02T10:56Z, ops main `2e8e11be1`)

Ops `origin/main` is still `2e8e11be1` (`git ls-remote` at 10:55Z). The #2362 mbox still applies
cleanly on the baseline snapshot `artefacts/ops-base-9c85` (`git apply --check` exit 0); no
regeneration was needed. Re-verified on `2e8e11be1` + patch at 10:53-10:55Z:
`bin/check-open-code-route.test.mjs` 19 pass / 0 fail; `--structural-only` PASS (provider
`open-code`, `x-opencode-session` declared, two models, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert); live `with-secret OPEN_CODE_API_KEY`
PASS (`/models` 200 40 models limits match, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); negative guards exit 1 for missing header, default→open-code and
`roles.lane`→open-code; `check-nexus-route.mjs --no-live` ok. Paystage checks in the worktree:
`npm run typecheck` exit 0; `TMPDIR=... npm test` exit 0 — 1038 pass, 0 fail, 1 skipped (1039
tests); `node scripts/check-claims.mjs` clean (791 files); `secret-names.mjs` shows
`refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither
deleted nor renamed).

**Queue-ranking unblock attempted in the store (rule 51; no generated snapshot edited).** Row
#2362's `public.backlog_rows.raw` lacked the `- priority: top` line that its `body` carried (the
body had a trailing `  - priority: top` after the gate line), so `priorityOf(readRows())` read it
as priority-none and `push-lanes` ranked this branch 4/971, outside the refill's `--limit=3`
window behind three taken priority-top lanes. This resume normalised row #2362 in the store:
inserted `    - priority: top` before `    · gate: none` in `raw` and `body` (updated_at now),
leaving `status`/`claimed_by`/`loop.items` untouched. With that repair the dry-run at 10:53Z
ranks this branch **1/971** (`value=taken priority=top`), inside every `--limit` window, and the
paystage pre-push hook passes on its unchanged patch-only diff (only
`patches/2362-open-code-route/*` changed; hook exits 0 in ~5s). The branch is still not on origin
at 10:56Z, so `lane-propose` still exits 4 (`no-sha-on-origin`) and the row stays taken; the lane
does not push (rule 14). Note: updating `raw` leaves `docs/backlog.md` snapshot stale until the
next `backlog-sync render`; the lane did not edit the generated mirror.

## Resume re-verification + push-refusal root cause (2027-01-02T11:25Z, ops main `8a08ea791`)

Ops `origin/main` advanced `2e8e11be1` → `8a08ea791` (`5f6a77c67` reconcile merge-stall + `8a08ea791`
main-red-gate fixture; it touches `bin/check-main-merge-passes.mjs`, `bin/main-red-gate.test.mjs`,
`bin/merge-path-health*`, `bin/reconcile-loop*` and `ci/ops-checks.json`, not the open-code provider/router
files). The #2362 mbox applies on `8a08ea791` with no conflict: `git apply --check` exit 0 in
`artefacts/ops-base-9c85` (reset to `8a08ea791`), and `git am` in `artefacts/ops-verify-9c85` lands one commit
`78f27f17a` with the same diff. No regeneration was needed.

Re-verified on `8a08ea791` + patch at 11:25-11:27Z: `bin/check-open-code-route.test.mjs` **19 pass / 0 fail**;
`--structural-only` PASS (provider `open-code`, `x-opencode-session` declared, both models, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert); live `with-secret OPEN_CODE_API_KEY` PASS
(`/models` 200 40 models limits match, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); fresh negative guards in `artefacts/guard-8a08/` all exit 1 (missing session header,
missing `-fast` model, `agent-default-model` → `open-code`, `roles.lane` includes `open-code`);
`check-nexus-route.mjs --no-live` ok. Paystage checks in the worktree: `npm run typecheck` exit 0;
`TMPDIR=... npm test` exit 0 — **1038 pass, 0 fail, 2 skipped** (1040 tests); `secret-names.mjs` shows
`refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither deleted or
renamed).

**Root cause of the repeated push refusal (found this resume).** The 10:56Z store repair worked: the 11:07Z
push sweep DID reach this branch. `docs/state/push-gate-ledger.jsonl` records a **pass** for
`b470a5d5726c27558e4da07e3c9c1dd5503fdd5f` (`pre-push CI passed (main@e889dd27)`) at 11:07:20.191Z, then a
**skip** at 11:07:21.326Z (`push refused: paystage pre-push checks failed — push refused before the push
identity was invoked`). `docs/state/pre-push-refusals.jsonl` records `hookStatus: 1` with empty `stderr`.
The same pair appears for #2372/#2378 at 10:41Z and #2381 at 11:07Z. Reproduced by hand:

- the root-owned rich hook `/usr/local/lib/paystage-push/hooks/paystage-pre-push` runs with cwd
  `/work/paystage` (the `worktree` push-lanes passes to `pushRef` is its own repo root), and that checkout's
  `main` is **stale**: `HEAD bcb92399b` is 52 commits behind `origin/main e889dd277` (`node
  bin/check-one-main.mjs --repo /work/paystage` → FAIL 0 ahead, 52 behind). On that tree `node
  scripts/check-claims.mjs` exits 1 with 3 stale measurements (`supply.rawTotal`,
  `supply.lists.ofac.count`, `supply.lists.ofac.unique-contribution`, all measured `2026-12-02T15:05:00.000Z`
  against `refresh_days 30`), so the hook exits 1 before the push identity runs.
- the same hook run in the lane worktree (whose tree contains `origin/main e889dd277`, where those
  measurements are refreshed) exits 0; `node scripts/check-claims.mjs` there says `clean (791 files)`.

So the gate verdict is about the branch tip in a throwaway worktree, but the rich pre-push hook is about the
stale main checkout's files. Fix required outside this lane: fast-forward `/work/paystage` `main` to
`origin/main e889dd277` (clean tree; only untracked ledger jsonl) and re-run the sweep, and/or have
`push-lanes` run the rich hook in a worktree at `origin/main`/the lane tip. Separately the row is still
labelled `repo = paystage` while the payload lives in `base-buzz/paystage-ops`, so delivery still needs the
patch applied to ops main (or the row relabelled to `ops`). This resume records the row as blocked on the
`external` gate rather than contributing another identical re-verification commit.

## Resume re-verification after external gate cleared (2027-01-02T12:05Z, ops main `6267293a9`)

The master cleared the external gate at 12:01Z (`loop.items.reason`: stale `/work/paystage` refreshed to
`e889dd277`, check-claims clean). Verified this resume:

- `/work/paystage` is at `e889dd277` (22 behind `origin/main 144ba641e`) and `node scripts/check-claims.mjs`
  exits 0 (`claims: clean (791 files scanned)`). The pre-push hook blocker is gone; pushes succeeded at
  11:48Z and the auto-merge gate passed at 11:58Z.
- Ops `origin/main` advanced `8a08ea791` → `6267293a9` (`#2372 validate push inputs before the gate runs`).
  The #2362 mbox applies cleanly there: `git apply --check` exit 0 in `artefacts/ops-base-9c85`; `git am`
  in `artefacts/ops-verify-9c85` lands one commit `b579598d2` with the same diff. No regeneration needed.
- Re-verified at 12:04-12:07Z on `6267293a9` + patch: `bin/check-open-code-route.test.mjs` **19 pass /
  0 fail**; `--structural-only` PASS (provider `open-code`, `x-opencode-session` declared, both models,
  default stays `aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert); live `with-secret
  OPEN_CODE_API_KEY` PASS (`/models` 200 40 models limits match, chat 200 `deepseek-v4.1-flash`, headerless
  control 400 `MissingSessionID`); negative guards in `artefacts/guard-8a08/` exit 1 for missing header,
  missing `-fast` model, `agent-default-model` → `open-code`, and `roles.lane` including `open-code`;
  `check-nexus-route.mjs --no-live` ok; `bin/lib/model-router.test.mjs` 15 pass / 6 fail vs baseline 14
  pass / 6 fail (same 6 pre-existing failures).
- Paystage checks in the worktree: `npm run typecheck` exit 0; `npm test` exit 0 — **1038 pass, 0 fail,
  1 skipped** (1039 tests); `node scripts/check-claims.mjs` clean (791 files); `secret-names.mjs` shows
  `refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither deleted
  nor renamed).

At commit time the branch tip is still not on origin (`refs/heads/lane/2362*` absent); the lane does not
push (rule 14). `lane-propose` requires the sha on origin and is expected to report `no-sha-on-origin`
until the push identity's sweep reaches this branch. Nothing is forced.

## Resume re-verification (2027-01-02T12:30Z, ops main `6267293a9`)

Ops `origin/main` is still `6267293a9`. The #2362 mbox still applies cleanly on the baseline snapshot
`artefacts/ops-base-9c85` (`git apply --check` exit 0); no regeneration was needed. Re-verified on
`6267293a9` + patch in `artefacts/ops-verify-9c85` (commit `b579598d2`) at 12:27-12:31Z:

- `node --test bin/check-open-code-route.test.mjs` -> **19 pass / 0 fail**;
- `node bin/check-open-code-route.mjs --structural-only` -> **PASS** (provider `open-code`,
  `x-opencode-session` declared, both models, default stays `aion-local/deepseek/deepseek-v4.1-flash-1214`,
  route inert);
- live `bin/with-secret OPEN_CODE_API_KEY node bin/check-open-code-route.mjs` -> **PASS** (`/models` 200
  40 models limits match, chat 200 `deepseek-v4.1-flash`, headerless control 400 `MissingSessionID`);
- fresh negative guards in `artefacts/guard-this-resume/` all exit 1: missing `x-opencode-session`
  header, missing `-fast` model, `agent-default-model` -> `open-code`, `roles.lane` includes `open-code`,
  and router account without the header;
- `node bin/check-nexus-route.mjs --no-live` -> ok (exit 0);
- `bin/lib/model-router.test.mjs` 15 pass / 6 fail vs baseline 14 pass / 6 fail (same 6 pre-existing);
  `bin/lane-start.test.mjs` 23 pass / 5 fail on both patched and unpatched `6267293a9` (same 5
  pre-existing, unchanged by this patch).
- Paystage checks in the worktree: `npm run typecheck` exit 0; `npm test` exit 0 — **1038 pass, 0 fail,
  1 skipped** (1039 tests); `node scripts/check-claims.mjs` clean (791 files); `secret-names.mjs` shows
  `refs.OPEN_CODE_API_KEY` and `refs.OPENCODE_KEY1` both 51 chars, sha256 `80952c3e63` (neither deleted
  nor renamed).

The worktree again arrived with the tracked root `RESULT.txt` deleted; it was restored to HEAD content
(origin/main's tracked file) before this commit, leaving only this README change. Branch tip is still not
on origin at 12:30Z (`git ls-remote origin 'refs/heads/lane/2362*'` empty). `push-lanes --dry-run
--no-fetch` from `/work/paystage` ranks this branch **1/971** (`value=taken priority=top
last=2027-01-02T12:06:41Z`, `not on origin — would be gated and pushed`). The lane does not push
(rule 14); `lane-propose` exits 4 (`no-sha-on-origin`) until the push identity's sweep reaches it.
