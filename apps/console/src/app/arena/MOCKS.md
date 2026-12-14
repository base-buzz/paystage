# the402pump deck — mock manifest

Every element on the deck that carries `data-mock="true"` is listed here with the row that will replace it.
The mock policy is in `docs/plan/pumpfun-deck-clone.md` §7: a mock may complete a layout region whose real
query does not exist yet, only behind `data-mock="true"`, and the mock's panel header must say `sample`.

`node scripts/check-arena-mocks.mjs` fails when a `data-mock` element is missing from this table, when a
listed id is not in the source, or when a replacement row is closed in the backlog.

| mock id | surface | what is mocked | replacement row |
| --- | --- | --- | --- |
| `callouts-column` | column 2 — Callouts | the whole callout body; the column chrome, tabs and footer are real | #1166 |
| `callouts-card-1` | column 2 — newest callout card | sample handle `research`, body, state chip and footer counts | #1166 |
| `callouts-card-2` | column 2 — middle callout card | sample handle `lane/1151`, body, state chip and footer counts | #1166 |
| `callouts-card-3` | column 2 — oldest callout card | sample handle `ops`, body, state chip and footer counts | #1166 |

Replacement row:

- **#1166** — *Expose loop.items over the loop API so the Queue tab can show row age and a true p50.*
  The plan maps a callout's body to a row's ask/work note from `loop.items` and its handle to the
  workstream that filed it. Until that read exists, the Callouts column stays explicitly `sample`.
