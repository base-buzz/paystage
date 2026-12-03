# The arena crown (#677) — derived from the ladder, dated by its run

Status: planned 2026-12-03. Points only. No payout path, no wallet read or write, no prize.

## The row this closes

#677 is the surviving half of the retired bounty row. Season 1 decided that **points are the
prize**, so the crown is not a payment and not a title the project grants. It is the top of the
season ladder:

- any player can take the seat by recording more points than the holder;
- the holder defends it by scoring more than the challenger;
- the badge is **earned by points and lost by being overtaken**, granted by the scoreboard on
  every read rather than by an admin action.

## Where the seat is derived from

The only input is `arena_beacons` — the same table the ladders already read: one valid row per
player per UTC day, carrying `player`, `day`, `points` and (optionally) `provenance`. The crown
is a pure function over those rows:

`deriveCrown(rows, { today, windows, roster })`

in `apps/console/src/lib/arena-social.ts`:

1. Resolve the **current window** with `seasonIdForDay(today, windows)` and keep only valid rows
   whose `day` falls inside it, up to `today`. A pre-season row is not a claim on this seat.
2. Walk the window's distinct days in ascending order, accumulating each player's points and
   provenance `Split` up to and including that day. After each day, rank exactly as `soloLadder`
   ranks (points descending, then handle ascending) and record who led.
3. The **holder** is the leader after the last day in the window that has a recorded row. If no
   row has ever been recorded in the window, there is no holder — the page says so rather than
   naming a default.
4. The holder's row (`points`, `split`) is the same row the solo ladder shows at rank 1, so the
   crown cannot disagree with the board.

Nothing is written. There is no stored seat, no `holder` column, no admin route and no request
that hands the crown over. Re-running the derivation over the same rows produces the same
holder; adding a row that overtakes produces a different one on the next read. That is the
whole overtake mechanism.

## How the date the seat was taken is recorded

The date is **derived from the same daily records**, not granted and not stored:

1. Keep the leader for each day walked above, as `{ day, handle }`.
2. Scan backwards from the latest day while the leader is still the current holder.
3. `since` is the day at the start of that contiguous run at the top. If the holder's current
   run began when the window opened, `since` is the first day with a row in the window.

Example: ada leads on days 1–2, grace overtakes on day 3, ada retakes on day 5. The holder is
ada and `since` is day 5 — not the season start and not the day ada first ever led. A run is
broken by any day on which the ranked leader is someone else; a day with no rows does not
change the leader.

`previousHandle` names the player displaced at the start of the run (or `null` for the first
holder), so the page can say the seat changed hands without storing a history.

## What the page says about consideration

The crown panel (`ArenaSocialPanels.tsx`, above the tabs, so it is visible on every tab) states
three things in plain text:

- the holder's handle, their points and provenance composition, and the date they took the seat;
- that the badge follows the scoreboard — earned by points, lost by being overtaken;
- **no money changes hands for the crown**: no prize, no fee, no purchase.

`CROWN_CONSIDERATION` is the one string the page renders for the third point. It is consistent
with the terms page's existing "Bounties, badges and the arena" paragraph: a bounty awards
points, points have no cash value, and a badge carries no monetary value. The crown is a badge
in that vocabulary, so it inherits the same rule rather than inventing a second one.

## Vocabulary and invariants

- Provenance reuses `arena-provenance.ts` (`Split`, `normaliseProvenance`, `addSplit`,
  `splitTotal`, `rankComposition`). There is no second vocabulary and no second formatter.
- `splitTotal(crown.split) === crown.points`, exactly as every `PlayerSeasonScore`.
- The crown is read from the settlement window; it is never derived from an HTTP request, an
  admin action or a stored grant.
- The existing no-payout guard stays in force: no payout-shaped identifier or positive string,
  no wallet field, no write in the social read.

## Tests

`apps/console/tests/arena-crown.test.ts` proves:

1. the holder is the top of the derived ladder, and identical rows derive the same seat (there
   is no stored holder to diverge from the board);
2. `since` is the first day of the current run at the top, including a lead that is lost and
   retaken;
3. appending an overtaking day's row changes the holder on the next read with no write, request
   or admin action, and moves `since` to the overtake day;
4. the panel renders the holder, the date and the consideration line, and no crown string
   implies payment;
5. a pre-season row cannot claim the current window's seat.
