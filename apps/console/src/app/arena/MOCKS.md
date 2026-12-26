# Deck mock manifest (Lane A)

Every element on `the402pump.fun` that renders sample content in this lane appears below with the work package that
will replace it. The rule from `docs/plan/pumpfun-deck-clone.md` §7 is enforceable, not documentary: an element carries
`data-mock="true"` while its row here is open, and the marker comes off row by row as the real read lands. Nothing in
this file is a measured figure, and no sample number is presented as one — each column's header says `sample` and its
tab strip carries the window and as-of the real read will use.

The seller rows, the callout cards and the rail's verdict ticker were replaced by **#1098** on 2026-12-14; the
leaderboard remains the sub-item **#1151-B3** of the data lane. The marker comes off an element when its real read
lands, and this file is the list of what is still mocked — not a description of the whole page.

| # | Mocked element | Where | Replaced by |
|---|---|---|---|
| 1 | `sample` chip in the column header | the leaderboard sample column | removed when the column's read is live — **#1151-B3** |
| 2 | ~~Seller rows ×12~~ — **replaced 2026-12-14** | `SellersColumn` | settlement read + 24 hourly buckets — **#1098** |
| 3 | ~~Seller tab count~~ — **replaced** | Sellers tab strip | derived row count — **#1098** |
| 4 | ~~Sellers `as of sample`~~ — **replaced** | Sellers tab strip | request-time as-of stamp — **#1098** |
| 5 | ~~Sellers `7d` window control~~ — **replaced** | Sellers tab strip | `24h`, the window the figure and line share — **#1098** |
| 6 | ~~Callout cards ×5~~ — **replaced** | `CalloutsColumn` | `loop.events` / `loop.items` + `loop.explain_ready` — **#1098** |
| 7 | ~~Callout tab count~~ — **replaced** | Callouts tab strip | derived per-query count — **#1098** |
| 8 | ~~Callouts `as of sample`~~ — **replaced** | Callouts tab strip | request-time as-of stamp — **#1098** |
| 9 | Leaderboard top card: `Live` chip, `Season 1 points` total `12,480 pts`, four counters (`1,284 / 63 / 19 / 7d`), `Join with a handle` CTA, terms line | `LeaderboardColumn` | derived season points + settlement/payer counters; `Live` bound to settlement freshness, `Stale` when > 10 min old — **#1151-B3** |
| 10 | ~~Standings rows ×7~~ — replaced by the derived settlement ladder, each row linking to `/arena/seller/<host>` (**#998**) | `LeaderboardColumn` | derived ladder — **done** |
| 11 | ~~Leaderboard tab count `n 7`~~ — now the derived row count (**#998**) | Leaderboard tab strip | **done** |
| 12 | ~~Leaderboard `as of sample · 20:31 NZDT`~~ — now the request-time NZDT stamp (**#998**) | Leaderboard tab strip | **done** |
| 13 | Footer line `sample rows — settlement read lands in the data lane` | `DeckFooter` | leaderboard source + as-of — **#1151-B3** |

## Sample chrome (not data)

These are interactive-looking controls the reference has and this lane renders so the layout is complete. They are
deliberately inert and say so in their `title`; none is a navigation target we do not serve. Lane C wires the motion,
Lane B supplies the content the menus would show. They are not `data-mock` data elements, so they are listed here rather
than marked.

| Element | Columns | Behaviour in Lane A | Wired by |
|---|---|---|---|
| Title dropdown trigger | all | button, no menu | Lane B (view options) / Lane C (popover motion) |
| Legend, Filters, Split down, Split right, Expand, Close, kebab | measured per column | buttons, no action | Lane C |
| `24h ⌄` window control | Sellers | button, `24h` fixed | Lane B |
| `Mint +` | top bar | real link to `https://mint402.xyz` | shipped |
| `Sign in` | top bar | anchors to `#join` | accounts lane |
| `More ⌄` | top bar | real `<details>` menu | shipped |
| Search field | top bar | real `⌘K` / `Ctrl-K` focus binding | shipped; filtering lands with the data |

## What is **not** mocked

- The fourth column, `StocksColumn` (titled Ledger, `#ledger`): it reads the settlement tape through `readBoard()` /
  `deriveLedger()` and renders recent USDC settlements with their network and time, plus the verdict ticker
  (`loop.events` closures and refusals, newest first). Its `LIVE` chip is bound to the newest settlement's age
  (`LIVE_WINDOW_MS = 10 minutes`), never a timer, and an unreadable read renders the absence, not zero rows. Each
  amount links to its BaseScan transaction.
- The top settlement line in the Sellers and Ledger columns and the Season 1 points rule beside the seller rows are
  real (#1309): `deriveLedger()` returns the largest 7-day settlement with its tx hash, and the rule is the shipped
  `SEASON_POINTS_NOTE` from `arena-social.ts` — not sample content.
- The seller rows (Sellers) derive a 24h settlement count, its delta against the previous 24h and 24 stored hourly
  buckets from the same settlement read (#1098); a row with no movement in either window says `no movement`.
- The callout cards (Callouts) are the loop's rows from `GET /board` on the loop API (#1098), with `new` /
  `one condition from done` / `closed` as queries, a 24h event figure and sparkline per card, and a `take` action with
  the row's lane preset.
- The ticker band: it renders the existing live Base feed (`ArenaLive`), including its cursor, flash-on-diff and
  committed-capture fallback.
- The shell: 64px top bar, 32px ticker, the `360 / 450 / 360` flex deck, 45px header and tab strip, 56px rows, 33px
  footer, and the published colour tokens.
- The reduced-motion switch and the keyframe names/timings in `deck.css`.
- The `no token` badge is the reference's styling but our content: the class does not invent a token.
