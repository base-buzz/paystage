# Deck mock manifest (Lane A)

Every element on `the402pump.fun` that renders sample content in this lane appears below with the work package that
will replace it. The rule from `docs/plan/pumpfun-deck-clone.md` §7 is enforceable, not documentary: an element carries
`data-mock="true"` while its row here is open, and the marker comes off row by row as the real read lands. Nothing in
this file is a measured figure, and no sample number is presented as one — each column's header says `sample` and its
tab strip carries the window and as-of the real read will use.

Replacement packages are sub-items of **#1151** (Lane B, the data lane). They are not separate backlog numbers yet; if
Lane B is split into rows, the ids go in the third column and this file changes with them.

| # | Mocked element | Where | Replaced by |
|---|---|---|---|
| 1 | `sample` chip in the column header | the three sample columns | removed when the column's read is live — **#1151-B1/B2/B3** |
| 2 | Seller rows ×12 (host, rank, external/self-funded, transfers index, 7d change, `no token` badge) | `SellersColumn` | board settlement snapshot read — **#1151-B1** |
| 3 | Seller tab count `n 12` | Sellers tab strip | derived row count — **#1151-B1** |
| 4 | Sellers `as of 20:31 NZDT` (sample clock) | Sellers tab strip | request-time as-of stamp — **#1151-B1** |
| 5 | Sellers `7d` window control | Sellers tab strip | stays `7d`; the control gains its `1h/4h/12h/24h` faces only when those windows have a real read — **#1151-B1** |
| 6 | Callout cards ×5 (handle, age, body, `State`/`Row`/`Age` chip, footer counts) | `CalloutsColumn` | `loop.events` / `loop.items` read — **#1151-B2** |
| 7 | Callout tab count `n 5` | Callouts tab strip | derived card count — **#1151-B2** |
| 8 | Callouts `as of sample · 20:31 NZDT` | Callouts tab strip | request-time as-of stamp — **#1151-B2** |
| 9 | Leaderboard top card: `Live` chip, `Season 1 points` total `12,480 pts`, four counters (`1,284 / 63 / 19 / 7d`), `Join with a handle` CTA, terms line | `LeaderboardColumn` | derived season points + settlement/payer counters; `Live` bound to settlement freshness, `Stale` when > 10 min old — **#1151-B3** |
| 10 | ~~Standings rows ×7~~ — replaced by the derived settlement ladder, each row linking to `/arena/seller/<host>` (**#998**) | `LeaderboardColumn` | derived ladder — **done** |
| 11 | ~~Leaderboard tab count `n 7`~~ — now the derived row count (**#998**) | Leaderboard tab strip | **done** |
| 12 | ~~Leaderboard `as of sample · 20:31 NZDT`~~ — now the request-time NZDT stamp (**#998**) | Leaderboard tab strip | **done** |
| 13 | Footer line `sample rows — settlement read lands in the data lane` | `DeckFooter` | settlement source + as-of — **#1151-B1/B2/B3** |

## Sample chrome (not data)

These are interactive-looking controls the reference has and this lane renders so the layout is complete. They are
deliberately inert and say so in their `title`; none is a navigation target we do not serve. Lane C wires the motion,
Lane B supplies the content the menus would show. They are not `data-mock` data elements, so they are listed here rather
than marked.

| Element | Columns | Behaviour in Lane A | Wired by |
|---|---|---|---|
| Title dropdown trigger | all | button, no menu | Lane B (view options) / Lane C (popover motion) |
| Legend, Filters, Split down, Split right, Expand, Close, kebab | measured per column | buttons, no action | Lane C |
| `7d ⌄` window control | Sellers | button, `7d` fixed | Lane B |
| `Mint +` | top bar | real link to `https://mint402.xyz` | shipped |
| `Sign in` | top bar | anchors to `#join` | accounts lane |
| `More ⌄` | top bar | real `<details>` menu | shipped |
| Search field | top bar | real `⌘K` / `Ctrl-K` focus binding | shipped; filtering lands with the data |

## What is **not** mocked

- The fourth column, `StocksColumn` (titled Ledger, `#ledger`): it reads the settlement tape through `readBoard()` /
  `deriveLedger()` and renders recent USDC settlements with their network and time. Its `LIVE` chip is bound to the
  newest settlement's age (`LIVE_WINDOW_MS = 10 minutes`), never a timer, and an unreadable read renders the absence,
  not zero rows. Each amount links to its BaseScan transaction.
- The top settlement line in the Sellers and Ledger columns and the Season 1 points rule beside the seller rows are
  real (#1309): `deriveLedger()` returns the largest 7-day settlement with its tx hash, and the rule is the shipped
  `SEASON_POINTS_NOTE` from `arena-social.ts` — not sample content.
- The ticker band: it renders the existing live Base feed (`ArenaLive`), including its cursor, flash-on-diff and
  committed-capture fallback.
- The shell: 64px top bar, 32px ticker, the `360 / 450 / 360` flex deck, 45px header and tab strip, 56px rows, 33px
  footer, and the published colour tokens.
- The reduced-motion switch and the keyframe names/timings in `deck.css`.
- The `no token` badge is the reference's styling but our content: the class does not invent a token.
