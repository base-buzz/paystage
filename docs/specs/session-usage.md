# Session token usage — one `usage` event per model call

**Status:** implemented in this tree (#1109), 2026-12-14. The row's done-when is written
against the harness session log; this is the paystage-side reader, materializer and guard.

## Why it exists

The 2026-12-13 cost audit could not answer *"would switching route lower our bill?"* from our
own data: the session log had steps, tool calls and assistant messages, but no event named
`usage`. The harness does record the provider's own usage block on every
`assistant/message` (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`)
and the routed provider/model on `message.source`. What it does not write is a stable event
that a reader can total without knowing the message shape.

This lane adds that event. It is **derived from the provider's numbers, never estimated**:
there is no character count and no token arithmetic anywhere in the reader. A call with no
usage block is a finding, not a zero.

## The event

One JSON object per line in `usage.v1.jsonl`, beside the session's
`session.v4.jsonl[.zstd]`:

```json
{"type":"usage","v":1,"at":"2026-12-14T09:00:24.000Z","session":"session-...",
 "seq":16,"turn":1,"step":1,
 "provider":"opengateway","model":"deepseek/deepseek-v4.1-flash-eco",
 "prompt_tokens":21964,"prompt_cache_hit_tokens":5376,"prompt_cache_write_tokens":0,
 "completion_tokens":210,"total_tokens":22174,"latency_ms":3843,"first_token_ms":2817}
```

| field | meaning |
|---|---|
| `provider`, `model` | the exact route recorded on `assistant/message.message.source` |
| `prompt_tokens` | the whole prompt: uncached input + cache read + cache write. When a provider's `totalTokens` shows `inputTokens` already includes the cache, it is not counted twice |
| `prompt_cache_hit_tokens` | the provider's `cacheReadTokens` |
| `prompt_cache_write_tokens` | the provider's `cacheWriteTokens` (often absent, then `0`) |
| `completion_tokens` | the provider's `outputTokens` |
| `total_tokens` | the provider's `totalTokens` when present, otherwise prompt + completion |
| `latency_ms` | wall time from `step/start` to the settled assistant message; includes queueing and streaming |
| `first_token_ms` | first content chunk minus `step/start`; `null` when the stream has no content frame |
| `seq` | the assistant message's `seq`, so a reader can join a call to its event |
| `session` | the session header id, not the directory name |

`type` is exactly `usage`. A log that already carries an inline `{"type":"usage"}` event
(a future harness) covers its call without a companion file; the reader prefers the inline
record and the check accepts either. An inline event may nest that record under `data` (like
other harness events) or carry the same top-level shape as the companion file.

## Commands

```sh
# One day's tokens and cache share. UTC day boundary; default is today.
node bin/session-usage.mjs --day 2026-12-14

# Every retained day.
node bin/session-usage.mjs --all

# Materialize one usage event per call in each session directory. Idempotent; atomic rename.
node bin/session-usage.mjs --write

# Machine-readable.
node bin/session-usage.mjs --day 2026-12-14 --json

# The guard: every model call has a usage event, or exit 1.
node bin/check-session-usage.mjs
node bin/check-session-usage.mjs --sessions /path/to/sessions
node bin/check-session-usage.mjs --fixtures bin/fixtures/session-usage/good
```

The reader defaults to `$DSH_HOME/sessions` (or `~/.dsh/sessions`). It pre-filters
irrelevant lines before `JSON.parse`, so a 600 MB compressed store totals in about 12
seconds; it does not retain parsed events across sessions. For `--day`, a file last
modified before the day began is skipped. For `--all` or `--write`, every file is read.

Measured on this host at 2026-12-14T09:15Z: **104 session logs, 12,302 calls,
2,355,441,319 prompt tokens, 99.13% cache hit, 7,054,267 completion tokens, 9.9 s.** The
figure is a snapshot of a live store and is not a published cost; it is the reader's
self-check, and a rerun gives the current figure.

## The guard

`bin/check-session-usage.mjs` walks every session log, counts model calls (`assistant/message`
whose `message.source.kind` is `model`, or whose source names a provider and model), and
requires an event for each:

- a `usage` event inline in the session log, or
- a matching `seq` in `usage.v1.jsonl` beside it.

A usage block on the assistant message **does not satisfy the check by itself**. That block
is the source the event is derived from; the row asks for an event a reader can total
without knowing the message shape. A materializable failure names the write command; a call whose
assistant message carries no usage block says so instead, because `--write` cannot invent the
provider's numbers.

Exit codes: `0` every call covered · `1` an uncovered call, an invalid record, or a usage
event with no call · `2` the store/fixture tree is missing or unreadable.

The guard does not stop at presence. For every covered call it recomputes the normalized
record from the assistant message and compares `provider`, `model`, `prompt_tokens`,
`prompt_cache_hit_tokens`, `prompt_cache_write_tokens`, `completion_tokens`, `total_tokens`
and `latency_ms` field by field. A stale companion, a hand-edited token count, a duplicate
`seq`, or an event whose message has no usage block fails. `--write` can repair a missing or
stale companion, but it cannot make an unverified number valid.

The fixtures pin the four cases:

| fixture | calls | usage events | check |
|---|---:|---:|---|
| `good` | 3 | 3 | pass |
| `bad` | 2 | 0 | fail: "no usage event" |
| `partial` | 2 | 1 | fail: names the uncovered `seq` |
| `inline` | 1 | 1 (in the log) | pass |

CI runs the guard on `good` and the test file, which also asserts `bad` and `partial` exit
`1`. The live harness store is not a CI input.

## Known limits

- **The companion is derived state, not a harness emission.** A session directory moved
  without `usage.v1.jsonl` loses the event, but not the numbers: the raw log still carries
  the provider's usage block, the reader totals it without the companion, and `--write`
  recreates the file. The guard is red until it is recreated, which is the signal the row
  asks for.
- **The companion is not written at request time.** Until a host/profile change makes the
  harness append the event live, `--write` after a session (or on a schedule) is the
  materializer. Every failure message names the command.
- **Failed attempts are not model calls with tokens.** The harness records a failed request
  as `assistant/attempt`, often with a zero usage chunk; it has no assistant message and no
  token usage to record. This reader counts `assistant/message` calls. A failed attempt that
  somehow reports nonzero tokens is outside this lane and should be added with the harness
  change, not guessed here.

## What it must not become

- **Not a cost in dollars.** The row says it explicitly: a per-token cost derived from
  character counts is a proxy dressed as spend. This reader carries tokens, cache share and
  latency; pricing is the spend ledger's job, and only the provider's own `usage.cost` or
  live catalogue may price a call.
- **Not a billing system.** The provider invoice is the truth; this is our own meter, and a
  disagreement between them is a finding, not a silent correction.
- **Not a substitute for a live harness event.** The companion is materialized from the
  log's own usage block by `--write`. Wiring the harness to append the event at request time
  is a host/profile change, not a paystage change; until then, `--write` (and the guard) are
  the mechanism that keeps the event set complete. A future inline `usage` event is accepted
  without a code change.

## Files

| path | role |
|---|---|
| `bin/lib/session-usage.mjs` | decode, fold, normalize, materialize, summarize, check |
| `bin/session-usage.mjs` | the one-command day total and `--write` |
| `bin/check-session-usage.mjs` | the coverage guard |
| `bin/session-usage.test.mjs` | the fixtures, the four cases and the CLI exit codes |
| `bin/fixtures/session-usage/` | committed session logs and companions |
