# #734 — the arena's live Base strip

The arena (`the402pump.fun/arena`) reads settlements from our events index. That is a report: the newest row is
already minutes old, and nothing on the page moves when a transfer lands. This lane adds a live strip fed by Base
mainnet itself.

## Transport: a short poll with a cursor, not SSE and not a Durable Object

`GET /arena/stream` answers two things in one request:

- `block` — `eth_blockNumber`, cached **2 s** server-side, so a 3 s poll cannot become a block-height stampede;
- `settlements` — the newest USDC `Transfer` logs since a cursor, decoded and labelled.

A cursor is `block:logIndex`. A second call with the first call's cursor returns only what landed after that position,
and an unchanged chain returns an empty list rather than replaying the window.

**Why not SSE or WebSocket/DO fan-out.** The console is a request-scoped Worker page (OpenNext); a poll needs no
persistent connection, no hibernating object, no new binding and no fan-out state, and its failure is a single honest
`503` the page degrades from. A WebSocket/Durable Object could shave the poll interval, but it adds infrastructure the
row does not need and a second failure mode (a closed socket that looks live). The measured update path is ~0.014 ms
per tick (`npm run measure:arena-frames`), so the poll interval is data-bound, not CPU-bound. Reversal cost if a DO
ever becomes worth it: replace the client's `fetch` loop; the endpoint contract and decode stay.

## The join is ours

A `Transfer` carries payer, payee and amount only. A seller is named **only when the payee is in the committed
registry** (settled market sellers joined to our probe's payees, facilitator settlement addresses excluded exactly as
`deriveMarket` excludes them). An unmatched payee renders `unknown · 0x…` with the reason; no seller name is invented.
Provenance follows `arena.ts`: `external`, `self-funded` (payer is an address the same seller controls) or `unknown`
(no payer — not possible from a log, but kept for the vocabulary).

## Degrade

Two consecutive failed or slow polls switch the strip to `arena-capture.generated.json`: its date, host count and the
sum of the observatory's per-host 7-day reported count, printed with `TRANSFERS_INDEX_LABEL`, plus a visible sentence
saying it is the committed capture and not a live reading. The page never shows an empty arena and never claims
freshness it does not have.

## Motion is earned by data

The client compares the frame it last rendered (`block`, newest settlement id) with the next one and flashes only
changed keys for 600 ms. A poll that returns the same numbers leaves the DOM still. `tests/arena-flash.test.ts` pins
the comparison; `tests/arena-degrade.test.ts` renders the view and asserts the flash class is per value.

## Measured, not asserted

`npm run measure:arena-frames` (in `apps/console`) prints payload bytes, `JSON.parse`, diff and row-format times over
120 fixture ticks at the row's measured Base rate (14 blocks and ≤3 transfers per 3 s poll). It states plainly that
this is **not** a browser frame time — no layout or paint is measured, because this machine has no browser dependency.
The total update path was ~0.014 ms per tick on 2026-12-11.
