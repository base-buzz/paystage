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
| Patch base | authored on ops `origin/main` `533fcad6d314570c3ceeb51439663b9bf242a906` (2027-01-02, the AION switch); re-verified 2027-01-02T08:38Z on ops `origin/main` `acf0a655d3a5b081cf88b1405d1aa4d20de97a14`; **also re-verified 2027-01-02 on `49b5b97a0b18bb40e74c0cc242ec55bd92b360ae` and earlier on `95faebd08eb7a5506221f083f5cc6a53de76f17c`** |
| Patch | `patches/2362-open-code-route/open-code-route.patch` (`git format-patch` mbox, one commit `a8996045f`; applies as `98268089` on `acf0a655d` in scratch clone `artefacts/ops-verify-acf0`, and as `a935cdc25` on `49b5b97a`) |
| Origin | rebased from agent-25's `feat/open-code-route` `bd9f7431acbf8e8db8eca2b65d385e11dae47a4b`; conflicts with the `nexus` / `aion-local` providers resolved keeping both (current default `aion-local/deepseek/deepseek-v4.1-flash-1214`, nexus kept for rollback) |
| Built in | scratch clone `/work/.wt/paystage-2362/artefacts/ops-verify-acf0` (current ops main `acf0a655d`; earlier `ops-verify-49` at `49b5b97a`, `ops-check-2362` at `95faebd08`, `6868ee802` before the AION switch) |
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

## Verification (scratch clone at ops main `49b5b97a` + this patch, 2027-01-02)

| Check | Result |
|---|---|
| `git am patches/2362-open-code-route/open-code-route.patch` on ops `origin/main` `49b5b97a` | clean, one commit (`a935cdc25` in the scratch clone) |
| `TMPDIR=/work/.wt/paystage-2362/artefacts/tmp node --test bin/check-open-code-route.test.mjs` | **19 pass, 0 fail** |
| `TMPDIR=... node bin/check-open-code-route.mjs --structural-only` | **PASS (exit 0)** — 2 models, header declared, default stays `aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert |
| `TMPDIR=... bin/with-secret OPEN_CODE_API_KEY node bin/check-open-code-route.mjs` | **PASS (exit 0)** — `/models` 200 (40 models, limits match), chat 200 (`deepseek-v4.1-flash`), control without header 400 `MissingSessionID` |
| `TMPDIR=... node bin/check-nexus-route.mjs --no-live` | **ok (exit 0)** — AION default intact |
| `TMPDIR=... node --test bin/lane-start.test.mjs` | 24 pass, 4 fail — the 4 failures reproduce identically on unmodified ops main `49b5b97a` (stale nexus expectations left by the AION switch); not caused by this patch |
| `TMPDIR=... node --test bin/lib/model-router.test.mjs` | 15 pass, 6 fail (baseline on unmodified `49b5b97a`: 14 pass, 6 fail) — the 6 failures reproduce identically; this patch adds 1 passing open-code assertion |
| `node /work/.wt/ops-run/bin/secret-names.mjs` | `OPEN_CODE_API_KEY` and `OPENCODE_KEY1` both present, 51 chars, sha256 `80952c3e63` — neither alias deleted or renamed |
| `git -C /work/.wt/ops-run apply --check` on ops `49b5b97a` | clean (exit 0) |

The 10 pre-existing failures (4 lane-start + 6 model-router) are on ops main `49b5b97a` without this patch
and are out of row scope; this patch does not add any failure.

## Resume re-verification (2027-01-02T08:55Z, ops main `acf0a655d`)

Ops `origin/main` is still `acf0a655d`. Re-verified in the scratch clone `artefacts/ops-verify-acf0`
(parent `acf0a655d`, patched commit `98268089`) and on a clean archive of the seven touched files from
`origin/main` (`git apply --check` exit 0; one 4-line offset in `ci/ops-checks.json`):
`bin/check-open-code-route.test.mjs` 19 pass / 0 fail; `--structural-only` PASS (provider `open-code`,
`x-opencode-session` declared, both models present, default stays
`aion-local/deepseek/deepseek-v4.1-flash-1214`, route inert — absent from `roles.lane`, preferences, free
pool and `PROVIDER_MODEL_FALLBACKS`); live `with-secret OPEN_CODE_API_KEY` PASS (`/models` 200 with 40
models and declared limits matching, chat 200 `deepseek-v4.1-flash`, headerless control 400
`MissingSessionID`); `check-nexus-route.mjs --no-live` ok; paystage `npm run typecheck` exit 0; `npm test`
1038 pass / 0 fail (1 skipped across both suites); `node scripts/check-claims.mjs` clean (791 files);
both vault aliases `OPEN_CODE_API_KEY` and `OPENCODE_KEY1` still present, 51 chars, sha256 `80952c3e63`.

Delivery is blocked only on the push identity. At 08:55Z `push-lanes --dry-run` on paystage ranks this
branch 6/971: the sweep runs `--limit=2` and the two taken priority-top lanes it gates (2381, 2377) fail
`check-claims.mjs` in the pre-push suite (pre-push-refusals 08:51Z, hookStatus 1), so the window never
reaches this branch; our branch passes `check-claims.mjs`. Separately the row's `priority: top` sits in
`public.backlog_rows.body` but not `raw`, so `priorityOf` reads it as priority-none. There is no #2362
entry in `docs/state/push-gate-ledger.jsonl`; `lane-propose` exits 4 (`no-sha-on-origin`) and the row
stays taken. Nothing is forced and no push is made from this lane (rule 14).
