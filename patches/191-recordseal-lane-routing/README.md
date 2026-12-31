# #191 — RunComputer plan endpoint at route 2 + OPEN_ROUTER triage-only (ops patch)

This is the #191 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in
the paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher
created `/work/.wt/paystage-191`, while the code the row names
(`bin/lib/model-router.mjs`, `docs/state/model-router.json`, `docs/state/model-routing-config.json`,
`bin/lane-start.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`.
The patch is the durable delivery (same convention as `patches/189-nvidia-lane-overflow/`).

**Prerequisite:** apply `patches/189-nvidia-lane-overflow/nvidia-lane-overflow.patch` first. #191
stacks on #189's NVIDIA overflow accounts and 429 exponential backoff; both apply cleanly in order
to ops `origin/main` `12ee49815`.

## Provenance

| Fact | Value |
|---|---|
| Row source | `loop.backlog_rows` #191 (operator Dave 2026-12-31 10:29 NZDT via gb; RunComputer 30-day plan takes overflow) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `12ee49815` + `patches/189-nvidia-lane-overflow/nvidia-lane-overflow.patch`; `git am` clean |
| Patch | `patches/191-recordseal-lane-routing/runcomputer-plan-lane-routing.patch` (`git format-patch` mbox) |
| Row state before delivery | `taken`, labelled `repo=paystage` |
| Live smoke evidence | `./bin/with-secret NEW_RUNCOMPUTER node bin/runcomputer-plan-smoke.mjs` on 2026-12-31T18:33Z: `runcomputer/plan` 200 (5.4s) and `qwen4-35b-a3b-uncensored-plan` 200 (3.4s), both clean `get_row_status` tool calls, no rate-limit headers. Re-run 18:38Z after the smoke was switched to the harness-style tool request: 200 (2.1s) and 200 (5.0s). |
| Route-decision test | `node bin/check-runcomputer-plan.mjs` — exit 0 (order, triage-only enforcement, plan/OpenRouter endpoint+key, 429 10m→6h backoff on every route) |
| Re-verified | 2026-12-31T18:42Z against ops `origin/main` `12ee49815` + #189: `git am` clean; `node bin/check-runcomputer-plan.mjs` exit 0; `node bin/check-nvidia-overflow.mjs` exit 0; `node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs bin/check-runcomputer-free-only.test.mjs bin/lib/model-routing-config.test.mjs bin/lib/lane-quota-cooling.test.mjs bin/lib/model-pool.test.mjs` 68 pass 0 fail |

## Apply

```sh
git checkout -b lane/191-runcomputer-plan origin/main
git am /work/.wt/paystage-189/patches/189-nvidia-lane-overflow/nvidia-lane-overflow.patch
git am /work/.wt/paystage-191/patches/191-recordseal-lane-routing/runcomputer-plan-lane-routing.patch
node bin/check-runcomputer-plan.mjs
node bin/check-nvidia-overflow.mjs
./bin/with-secret NEW_RUNCOMPUTER node bin/runcomputer-plan-smoke.mjs
```

Then relabel row #191 to `repo = ops` and propose the ops commits against #189 then #191. A lane
cannot relabel its own row.

## What it wires

The lane order becomes:

1. `runcomputer-holiday` — `deepseek-v4.1-flash-1214-holiday` at `https://api.runcomputer.id/v1`
2. `runcomputer-plan` — `runcomputer/plan` at `https://plan.runcomputer.id/v1` (key `NEW_RUNCOMPUTER`)
3. `runcomputer-plan-qwen` — `qwen4-35b-a3b-uncensored-plan` at `https://plan.runcomputer.id/v1` (key `NEW_RUNCOMPUTER`)
4. `nvidia-glm` → `nvidia-nemotron` → `nvidia-qwen` — the capped 1-2 lane NVIDIA overflow from #189
5. `account-3` — the existing Open Design account-3 route (still 402, no top-up)
6. `openrouter-triage` — `openrouter/auto` at `https://openrouter.ai/api/v1` (key `OPEN_ROUTER`), marked `triageOnly`

- **Triage-only is enforced, not just ordered:** `chooseRoute()` evaluates non-`triageOnly` accounts
  in a first pass and `openrouter-triage` only in a second pass, so even a preference list that puts
  OPEN_ROUTER first cannot preempt an available route above it. It is used only when every route
  above is cooling, at reserve or at capacity; when it is also blocked, the router holds with
  "rows stay queued".
- **Account-2 is not in the lane order:** the #191 confirmed order names account-3 (account-2 and
  account-3 both remain 402/no top-up); account-2 stays configured for the RM spare path and OpenGateway
  stays off.
- **429 cooldown/backoff on every route:** every account in the order uses `markAccountCooldown()`:
  a first 429 cools 10 minutes without Retry-After, repeated 429s double to a 6h cap (a present
  Retry-After is honoured), and a 402 keeps the 5h default. `bin/check-runcomputer-plan.mjs` walks
  all eight routes and asserts the cooldown, doubling, cap and fall-through for each.
- **Plan route allowlist:** `RUNCOMPUTER_MODELS` and `ALLOWED` in `check-runcomputer-free-only.mjs`
  add the two plan ids; the paid 1214 and solar-pro-4 stay refused.
- **lane-start:** `OPEN_ROUTER` is stripped from the lane child env (`PRIVATE_ENV`); the route-probe
  failover loop allows up to 10 attempts so a cooled route can fall through the whole 8-route pool.
- **OpenRouter overlay:** carries the same retryPolicy with `RATE_LIMIT` as RunComputer/NVIDIA so a
  lane-level 429 retries inside the session.

## Decision recorded

- **OPEN_ROUTER model = `openrouter/auto`** (alt: a provider-named cheap/free model; reverse cost:
  one string in `model-router.json` + `model-routing-config.json` + `OPENROUTER_TRIAGE_MODEL`). The
  row names the key and triage-only role but no model; `openrouter/auto` is the provider's own
  router id and the value already used by ops' 429 auto-recovery branch. The key's account limit
  was read 2026-12-31 via `GET https://openrouter.ai/api/v1/key`: limit $50, remaining $49.94
  (read only; no number is hard-coded into routing).

## Anomaly noted

- The bonus model `qwen4-35b-a3b-uncensored-plan` answers **403** `"Bonus model
  qwen4-35b-a3b-uncensored-plan is for coding agents only (Claude Code, Codex, OpenCode, Hermes, and
  similar)…"` to a plain one-token `"ping"` with no tools. The same model answers **200** with a
  clean `get_row_status` tool call (the lane shape), so the live smoke sends a tool call rather
  than a ping. `lane-start` does not cool on 403, so the one-token route probe does not block the
  route; the lane's own tool-calling request works.
- `bin/check-runcomputer-free-only.mjs` exits 1 on this host due to pre-existing `/home/dsh/.dsh`
  web-profile drift (`runcomputerplan` entry with `RUNCOMPUTERPLAN_API_KEY` and no retryPolicy),
  the same drift #189 recorded; CI (profiles absent) checks only the repo config and passes.
