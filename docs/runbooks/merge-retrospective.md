# Runbook: the weekly process retrospective and its recursion guard

Row #1207. A process that never reads its own log repeats its failures with more confidence each week. The
retrospective reads one process's log, classifies each event by cause, counts the causes, and emits **at most two
proposed rows**, each carrying the count that justified it. It never merges, never pushes, never commits and never
edits the queue or `docs/backlog.md`: its output is a row, and adopting a row is the normal row path.

## The recursion guard

A lane that watches a process and proposes improvements is useful and dangerous in the same way: it sees the
failure data more clearly than anyone, so it will be tempted to move the bar it is measured against. **An improver
that can edit its own success test will always pass.** So the split is fixed:

- **It may propose changes to the process's _inputs_** — which files a lane may touch, how fixtures are named, when
  a rebase happens, which probe shapes are tried.
- **It may not change the _criteria_ it is judged by** — the acceptance suite, the conflict policy, the review bar,
  or the definition of done.
- **Those criteria stay with the CoS and the operator.** The retrospective may name a conflict on an
  acceptance-suite file as an escalation, but it may not propose relaxing or deleting a test, check or policy.
- **Its output is a row, never a commit.** It never merges, never pushes and never edits the queue. Its own
  proposals are reviewed like any other row.
- **The guard is enforced, not remembered:** `node scripts/check-merge-retrospective.mjs` fails when the
  retrospective gains a filesystem write, a process spawn, a network call or a git mutation, when it proposes a row
  that targets a criteria path or drops the count, or when this runbook loses the guard.

## Weekly cadence

The retrospective runs **weekly** over the merge log, with a default **7-day window**:

```sh
node scripts/merge-retrospective.mjs --process merge --days 7
```

The GitHub workflow `.github/workflows/merge-retrospective.yml` runs it every Monday at 18:17 NZDT (cron
`"17 5 * * 1"` in UTC). It is read-only (`contents: read`) and never merges or pushes. On the host, where the merge
queue writes `/work/ops/.git/merge-queue-events.jsonl` and `/work/paystage/.git/merge-queue-events.jsonl`, the same
command reads both by default; `--events <path>` overrides the log, and `RETROSPECTIVE_MERGE_LOG` sets it from the
environment. A missing log is reported as a zero-event week, never as a silent success.

`node scripts/merge-retrospective.mjs --json` emits the machine report for a tick or the CoS. The report carries the
window, the event count (`popped` · `merged` · `refused` · `killed` for merge), **cause counts** (not anecdotes),
at most two **proposed rows**, and any escalation.

## What each proposed row carries

Each proposed row is a normal backlog row proposal with:

- the cause, with the count it was seen in the window (for example `count 3 · conflict-file:docs/backlog.md`);
- the share of events and the name of the log it came from;
- the input-side change it suggests, and `scope: inputs` with `touches_criteria: false`;
- the two owners of the criteria, **CoS and operator**.

A cause seen once is reported in the cause counts and earns no row. More than two repeating causes wait for a later
week; the count never disappears from the report.

## One template, five processes

All five processes share the same template — **read the process's own log, classify by cause, file the cause that
repeats, and let the two named owners decide the fix**:

| process | `--process` | log | repeated causes it looks for |
|---|---|---|---|
| merge | `merge` | `<git-common-dir>/merge-queue-events.jsonl` (one `loop.events` row per pop) | conflict files, stale base, red suite, push failure, killed after two conflicts |
| probe/sweep | `probe-sweep` | probe/sweep run log | which request shape produced the null (the R339/R348 lesson) |
| research loop | `research-loop` | research loop log | subjects that produced no row, or a row no lane could start |
| listings/release | `listings-release` | listings/release log | drift causes |
| row closure | `row-closure` | row closure log | rows closed without the instrument existing (R354's question) |

Every log uses the same JSONL event shape: a timestamp (`at`, `created_at` or `ts`) plus `cause` (or the process's
own `outcome`/`why`/`shape`/`drift`/`instrument_exists` fields). `node scripts/merge-retrospective.mjs
--list-processes` prints the five names and their default log paths.

## Running and checking it

```sh
node scripts/merge-retrospective.mjs --process merge --days 7      # the weekly human report
node scripts/merge-retrospective.mjs --process merge --json       # the machine report
node --test scripts/merge-retrospective.test.mjs                  # the shape, counts and guard tests
node scripts/check-merge-retrospective.mjs                        # the recursion guard check CI runs
```

The check reads the retrospective's source, runs all five processes over committed fixtures with a trap `git` on
`PATH`, asserts that no acceptance-suite file, working-tree file or git ref changes, and verifies that every
proposal carries its numeric count and touches no criteria. It is wired into `.github/workflows/ci.yml` and
`scripts/ci-local.mjs`.
