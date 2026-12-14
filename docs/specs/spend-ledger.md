# The spend ledger — one row per paid model call, priced at the window that was live

**Status:** implemented in this tree (#1224), 2026-12-14. The canonical operator spec is
`/work/ops/docs/specs/spend-ledger.md`; this copy is the implementation contract for the paystage tree, because the
row's paths resolve here when the lane's worktree is paystage. The two files must not drift in the rules below.

## Why it exists

`session-pulse` printed `Spend: n/a (no spend ledger)` because the money gate had no meter. Two older rows name the
absence — **#997** and the `pass-payable-data` proposal — and both say an in-process counter would be a lie across
instances. **The operator gates money; a gate with no meter is a promise, not a control.**

## What a row is

One JSON object per line, append-only, in `docs/state/spend.jsonl`:

```json
{"at":"2026-12-14T09:12:04.881Z","model":"google/gemini-3-flash-preview","provider":"opengateway",
 "window":{"source":"LIST","discount_percent":null,"until":null,
           "rates":{"prompt":0.0000005,"completion":0.000003,"input_cache_read":0.00000005},
           "list":{"prompt":0.0000005,"completion":0.000003,"input_cache_read":0.00000005},
           "read_at":"2026-12-14T09:12:04.500Z","source_url":"https://apis.opengateway.ai/v1/models"},
 "prompt_tokens":1092,"completion_tokens":100,"cached_tokens":0,
 "usd":0.000846,"provider_usd":0.000846,"computed_usd":0.000846,
 "caller":"subagent","call_id":"mint402-review-1","repo":"paystage"}
```

| field | why it is there |
|---|---|
| `at` | UTC ISO-8601. The day boundary for "today" is UTC; the report converts for the operator. |
| `model`, `provider` | the exact id routed to; a lane may use two models in one turn |
| `window` | **the pricing window that was live when the call was made** — `source` (`LIST` / `SCHEDULE_FIXED` / `SCHEDULE_PERCENT` / `FREE`, or `UNKNOWN` / `EXPIRED`), `discount_percent`, `until`, the provider's per-token `rates`, its `list` rates, `read_at` and `source_url`. Copied from the gateway's `/v1/models` block at call time, never from a constant |
| `prompt_tokens`, `completion_tokens`, `cached_tokens` | the response's own `usage` block. No estimation |
| `usd` | **the provider's own `usage.cost` when the response carries it**, otherwise in/out tokens × that window's per-token rate, cached tokens at `input_cache_read`, stored to 12 significant digits. **If a rate is unknown the row carries `"usd": null` and `"unpriced": "why"` — never a zero** |
| `provider_usd`, `computed_usd` | the gateway's own per-call `usage.cost`, and our arithmetic from the window. The check fails if they disagree by more than 5%, and the reconciliation prefers their sum to the shared balance delta |
| `caller` | `subagent` · `research` · `operator` · `system` · `backfill` — we know who called; the provider cannot tell us |
| `call_id` | the lane id or turn id, so a cost can be attributed to work |
| `repo` | `paystage` or `ops`, for the per-repo split |

A positive cost is never rounded to `$0` — a zero in this file is a claim that the call was free. The only null with a
known rate is an arithmetic underflow, and it carries a reason.

## Commands

```sh
# One paid call, one row. The answer goes to stdout; the row and the Spend line go to stderr.
bin/with-secret OPENGATEWAY_KEY node bin/paid-call.mjs \
  --model google/gemini-3-flash-preview \
  --caller research --call-id r374-review \
  --prompt "…"

# The state block's line.
node bin/spend-pulse.mjs

# The guard. Exit 0 clean, 1 a violation, 2 usage.
node bin/check-spend-ledger.mjs

# Reconcile a window against the provider's own credits balance (5% tolerance).
node bin/spend-reconcile.mjs --baseline
node bin/spend-reconcile.mjs --check
```

`bin/paid-call.mjs` resolves the model's live window from `/v1/models` before the call, then writes the row with the
response's `usage`. It refuses a model that is not in the catalogue or is retired, unless `--allow-unpriced` is
passed, in which case the call is made and the row is `null` with a reason. A failed HTTP call writes no row: it has
no usage block and is not a paid call.

## Rules

1. **The caller writes the row**, because the provider only sees an API key. `bin/paid-call.mjs` is the one wrapper;
   `bin/check-spend-ledger.mjs` fails a script in this tree that calls `apis.opengateway.ai` directly.
2. **`usd` is priced by the provider, never remembered.** The response's own `usage.cost` wins when it is present; otherwise
   the rate comes from the same provider catalogue the call was made under. `computed_usd` keeps our arithmetic visible, and
   the check fails if it disagrees with the provider's cost by more than 5%. A constant in our code would be stale by the
   next schedule change (rule 28).
3. **A call with an unknown rate is recorded unpriced, not dropped and not zeroed.** An absent row and a free call are
   different facts, and a total that includes only the priced rows must say so (`n priced of m`).
4. **The cap is checked, not remembered.** `Spend:` compares today's sum against `$20/month`; at 80% the line shows
   the percentage, and over the cap it says `over cap` in the same line. The number is allowed to be red.
5. **The ledger does not prove demand.** It records what *we* spent calling models; settlements are a different table
   (`events` with `decision='settled'`). **Never add them together.**

## What it must not become

- **Not a billing system.** The gateway's invoice is the truth; this is our own meter, and a disagreement between them
  is a finding, not a fix.
- **Not a per-turn cost printed in every reply.** One line in the state block; the detail lives here and in the file.
- **Not a place to hide a free tier.** A `$0.00` row from the free NVIDIA endpoint or a launch discount is recorded
  with `window.source` naming it, so a total can state what it includes.

## Reconciliation

The gateway serves `/v1/models`, `/v1/credits`, and a `usage.cost` inside every chat response. It does **not** serve a
usage-history endpoint (`/v1/usage`, `/v1/billing/usage`, `/v1/me/usage` and four neighbours returned HTTP 404 on
2026-12-14). Reconciliation therefore runs in two tiers:

1. **Per-call, exact.** Every row that carries the response's own `provider_usd` is compared with our `computed_usd`; the
   check fails if they differ by more than 5%. A window where every row carries `provider_usd` reconciles to the sum of
   the gateway's own costs and is immune to another consumer of the same key.
2. **Window, balance delta.** For older rows without `usage.cost`, `--baseline` records the credit balance at a timestamp
   and `--check` compares the balance drop to the ledger rows in that window. The difference must be within 5%.

Two blind spots are recorded rather than smoothed over:

- **It is a net balance delta, not gross usage.** A service credit or a refund can make the delta smaller and mask a
  missing row inside the 5% tolerance. It also cannot separate two consumers of the same key.
- **It cannot prove completeness.** A process that dies between the provider's response and the append leaves no row;
  the wrapper prints the unwritten row and exits 1, but no local check can reconstruct a call the process never
  recorded. The provider's invoice remains the truth, and a disagreement is a finding.

## The ops wiring

`/work/ops/bin/session-pulse.mjs` still reads `/work/ops/docs/state/spend.jsonl` and prints `n/a`; the ops tree is not
writable from this lane's worktree. The ledger lives in the paystage tree, and the exact one-block change to the ops
pulse is committed as `docs/specs/session-pulse-spend.patch`. The portable integration is one line:

```js
const spend = execFileSync(process.execPath, ["/work/paystage/bin/spend-pulse.mjs", "--ledger", "/work/paystage/docs/state/spend.jsonl"], { encoding: "utf8" }).trim();
```

or the module's `readLedger` + `summarize` pair. Until that line lands in ops, the real state block is unverified from
here, and `RESULT.txt` says so.

## Done when

`docs/state/spend.jsonl` gains a row per paid model call; `bin/spend-pulse.mjs` prints a real `Spend:` line with the
cap percentage; the sum reconciles to the gateway's own credit balance within 5%; and `bin/check-spend-ledger.mjs`
fails on a row missing its window, a zero that should be `null`, a `usd` that disagrees with its own window, or a day
total that disagrees with the pulse.
