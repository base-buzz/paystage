# Monthly reports

One file per month: `YYYY-MM-monthly.md`. The first edition is `2026-11-monthly.md` (edition zero).

## The six fixed sections

Every monthly edition carries these six headings, in this order, so a reader — or the scheduled
comparator — can find the same thing in the same place:

| Section | What belongs there |
|---|---|
| **Head** | The one-sentence state of the business: who called, who paid, what shipped, whether anyone used it. |
| **Totals** | The census and settlement totals, each with its population and measurement date. |
| **Rails** | Supply by rail (Base, Solana, networks, hosts) and what the snapshot cannot measure. |
| **Price bands** | Advertised median and p90 asks, concentration, and demand read beside the price. |
| **What changed** | Work landed this month, dated. In edition zero this is a first record, not a comparison. |
| **What's next** | The open queue, the next refresh, the named `unknown`s. |

## How later editions work

A new edition compares against the **newest prior edition**, not against a script's memory: read the
latest file in this directory, quote its dated figures, and show the delta. If the prior file for a
figure is missing, the delta is `unknown` — never interpolated.

## Rules

- Every number gets its source file and its measurement date. A sentence without one is cut or marked
  `unverified`.
- `unknown` is a first-class answer. A missing month, metric or comparison stays unknown.
- The report states what a number includes (our own loadgen, canary traffic, advertised asks rather
  than realised prices), not just the number.
- Keep it under ~1,200 words; use a table when the table is the answer.
