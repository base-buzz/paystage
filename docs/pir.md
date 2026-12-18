# The PIR on a closed row (#936)

The operator asked for confidence that a backlog row is actually done, not merely marked done: *"get confidence
that the backlog items are going through a PIR and if they are not actually done then the remedials end up back
in the backlog or done before completion."* A PIR is the review a row answers before it is struck.

## The record

The PIR is part of the row's own markdown block in `docs/backlog.md`, so the queue's mirror (`backlog_rows.raw`)
and the page read the same bytes. There is no second store to drift and no DDL:

```
936. Make closure pass a PIR …
    - done when: the closure path requires a PIR record — …
    - PIR: {"done_when":"…","evidence":["scripts/lib/pir.mjs","https://…"],"verdict":"pass","reviewed_at":"2026-12-14T08:00:00.000Z","reviewer":"session-…"}
```

It carries exactly the three things the row's done-when names:

| field | meaning |
|---|---|
| `done_when` | the row's condition, re-read and quoted exactly (whitespace-normalised). A paraphrase is not a re-read. |
| `evidence` | at least one file path, URL, commit sha or `#row` reference a reader can follow. |
| `verdict` | `pass` or `fail`. A `fail` also carries `remedial` — what goes back to the queue. |
| `reviewed_at`, `reviewer` | when and who. A record without both is not a review. |

One PIR per row. A duplicate is a finding, not a merge.

## Writing it

```
node scripts/write-pir.mjs --row 936 --verdict pass \
  --evidence "scripts/lib/pir.mjs,https://github.com/base-buzz/paystage/actions/runs/…" \
  --reviewed-by "$DSH_SESSION_ID" --write
```

The writer copies the row's current done-when itself, so the review cannot quote a condition the row no longer
has. A `--verdict fail` must name the remedial and the writer refuses to omit it. The default is a dry run.

## The closure path

`bin/close-shipped.mjs` is the closure path that turns a merged commit into a struck row. It now refuses to
strike unless the row carries a valid **pass** PIR:

- **missing or unreadable PIR** → the row is not closed; the script exits 1 and names the reason.
- **fail verdict** → the row stays in the queue and the script prints the remedial; it is not a closure.
- **pass verdict** → the row is struck, and the PIR stays in its block.
- **already struck** → the second run is a no-op; a close is idempotent and the file is left byte for byte.

The commit body evidence (`Verified:`, a URL, a test name) is still required. The commit body is the author's
claim; the PIR is the reviewer's check of the row, and neither substitutes for the other.

## The check

```
node scripts/check-closure-pir.mjs              # /work/ops/docs/backlog.md
node scripts/check-closure-pir.mjs --table      # live backlog_rows
node scripts/check-closure-pir.mjs --list       # offending rows
```

It fails on any closed row without a PIR, on any PIR that is invalid (bad JSON, stale done-when, no evidence, no
reviewer), and on any closed row whose PIR verdict is `fail`. It exits **2** when it has no source rather than
passing by default: "I could not read the backlog" is not "every closure is fine".

`scripts/lib/closure-pir-baseline.json` grandfathers the rows that were already closed when the rule landed.
The baseline is a ratchet: `--reset-baseline --reason "…"` may remove rows that now have a PIR and refuses to
add a new one. A PIR that exists is always judged, whatever the row's id.

## The page

`/backlog` reads `backlog_rows` at request time and renders a **PIR** column beside each closed row: the verdict,
the review date and reviewer, the evidence behind a disclosure, the done-when that was re-read, and the remedial
when the verdict is `fail`. A closed row with no PIR says `no PIR`; it is not rendered blank. That is the row's
own rule: a PIR the page cannot read is the same as no PIR.

Rows closed before the rule show `pre-rule` rather than a red `no PIR`, because the baseline grandfathers them;
the red state is reserved for a closure the check would also refuse. The page does **not** guess that from a date
in the row (a row's first date is usually its source): it uses the same baseline ids as the check, generated into
`apps/console/src/lib/closure-pir-baseline.ts` by `scripts/gen-console-pir-baseline.mjs`. A test fails if the two
sets disagree. At phone widths the table becomes one card per row, so the PIR is below the row's title instead of
off the right edge of a horizontally scrolling table.

## What is not yet covered, and why

The authoritative loop closure (`loop.close()` in `/work/ops`) still has its five gate conditions and does not
yet call this validator. That file lives in the **ops** repository; this lane's worktree is the paystage
repository and `/work/ops` is read-only here. The paystage closure path (`bin/close-shipped.mjs`) and the check
are in place, and the check makes an ops closure without a PIR visible rather than silent. The remaining change
is one condition in `ops/bin/lib/loop-gate.mjs` that imports `scripts/lib/pir.mjs` and refuses a row whose block
has no valid pass PIR. Until it lands, a closure that bypasses `close-shipped.mjs` is caught by the check, not
prevented by the gate.
