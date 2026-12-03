# #715 — the arena say-do gap

Status: lane `lane-715`, cut from `origin/main` in `/work/wt-715`. Never pushed.

The row: *every claim on the402pump.fun checkable by a stranger, every number labelled with
its provenance, and a join that ends in a rank that persists.*

The visual design was settled on 2026-12-03 and is **out of scope**. This lane changes copy,
labels, data and behaviour only: no colours, layout overhaul, fonts or animations, and no
wallet-moving path anywhere.

## What the page claims today

Read from the live page (`https://the402pump.fun/arena`, fetched 2026-12-03T05:31Z) and from
`apps/console/src/app/arena/`, `components/arena/`, `lib/arena.ts` and `lib/arena-social.ts`.

- **No purpose statement above the fold.** The first text is the wordmark `the402pump`, the
  tabs (`leaderboard coins ledger chains social`), a search box, `no token`, `live` and a
  clock. The closest answer is a panel note under *Coins*: "Endpoints, not tokens — one card
  per x402 seller." A stranger has to assemble the point of the page from panel headings.
- **The headline settlement figures state a unit that is not the one they count.** The Coins
  cards say `1314138 settlements · 7d`. The number is `listing.transfers7d` from
  `listings.generated.json`, sourced from the **x402 Observatory** snapshot captured
  2026-12-01, and its own definition is *"USDC transfers to payout addresses over 7 days, all
  networks — the observatory's count, not our index and not HTTP calls."* So the page calls
  transfers "settlements" and prints no provenance beside them.
- **The external / self-funded split has a different source from the count beside it.** The
  split is derived from our `events` index joined by payee (`lib/arena.ts`), while the count
  is the Observatory's. The page shows the split with no source and no window of its own.
- **The ledger names the unit but not the source.** "One settlement is one USDC transfer to a
  seller payee, counted once per transaction hash" is correct, but the page does not say the
  figures are read from our `events` index rather than the RPC stream, and the tape lines
  carry no transaction hash, so a stranger cannot open one settlement and check it.
- **The leaderboard says `pts unknown` but not what a row's order means.** It is ordered by
  the labelled settlements our index joined to each seller's payee over seven days; the page
  does not say that in those words.
- **The page implies a game a stranger cannot enter.** It shows a signed daily beacon read, a
  promise to "keep your rank" on `/board` (a different property), bounties worth points and
  ladders with empty states. There is no public join form or write route. The only write path
  is `POST /api/arena/beacon`, which requires an HMAC signed with `ARENA_BEACON_SECRET` and a
  freshness/nonce check. No shipped service signs one, and `arena-roster.ts` is an empty
  registry whose own comment names the write path as missing.
- **Footer claims are assertions.** "score read from settlements, never from HTTP calls" is
  true of the code, but nothing on the page lets a stranger check it.

## What a stranger can verify today

- They can read the page and follow seller links to the sellers' own hosts.
- They **cannot** open a ledger settlement on Basescan: `LedgerLine` has no transaction hash.
- They **cannot** check a Coins count: the page names neither the Observatory nor its date.
- They **cannot** check the leaderboard's order: no source, index or window is named.
- They **cannot** join, and the page never says so.
- The social read usually says "No points read (unreachable); the ladder is unreadable, not
  empty" — honest, but it is the only failure the page can show.

## What this lane changes

1. **Purpose above the fold.** Add one purpose band directly under the app bar, before the
   grid, from a single exported fixture string (`ARENA_PURPOSE`). Two sentences: what the page
   is, what a stranger can do on it today, and that joining is not open yet. A test renders
   the band and asserts its first (and only) paragraph is that fixture string, so the
   ten-second answer cannot drift from the page.
2. **Every settlement figure labelled with unit + window + provenance.**
   - Coins: `transfers · 7d · observatory` beside each count; the panel note names the x402
     Observatory, the 2026-12-01 capture, *all networks*, *not HTTP calls*, and says the
     external / self-funded split comes from our own `events` index.
   - Ledger: the headline names the window and the `events` index; the rule keeps the
     transfer definition and adds the source; `SCORE_RULE` is printed so the
     "never HTTP calls" claim has a sentence behind it.
   - Leaderboard: the note says each row is an x402 seller ordered by the USDC transfers
     (settlements) our index joined to its payee in the last seven days; points stay
     `unknown`.
   - Tape: each settlement gets its transaction hash and a Basescan link, so the one figure
     that can be checked on chain is checkable.
   - Footer/panels: link the Observatory source and the public source files that derive the
     labels.
3. **Join says what it is.** A plain notice in the social section: joining is not open yet;
   no form on the page creates a player; points are credited only by a signed daily beacon
   whose signing service is not shipped. No fake sign-up, no client-side points.
4. **Rank persistence is proven with a test.** The social model already closes a season by
   appending a record, so a credited player's all-time rank survives a reset. Add a test that
   builds a player's season from beacon rows, re-derives the ladder (reload), resets the
   season, and asserts the same handle and rank on all-time with an empty new season.
5. **No look-and-feel changes.** The purpose band uses the existing page tokens and type
   sizes; no colour, font, motion or grid change. No payout or wallet field.

## Files

| File | Change |
|---|---|
| `apps/console/src/lib/arena.ts` | `ARENA_PURPOSE`, unit/provenance constants, `tx` on `LedgerLine`. |
| `apps/console/src/components/arena/ArenaPanels.tsx` | Purpose band, labelled counts/split, source/tx links, join notice. |
| `apps/console/src/components/arena/ArenaSocialPanels.tsx` | Join-not-open notice beside the ladders. |
| `apps/console/src/app/arena/page.tsx` | Render the purpose band above the grid. |
| `apps/console/src/app/arena/arena.css` | A token-only rule for the purpose band (padding/border, existing colours/sizes). |
| `apps/console/tests/arena-purpose.test.ts` | Ten-second fixture test; no bare "settlements · 7d". |
| `apps/console/tests/arena-social.test.ts` | Join notice + rank persistence across reload and reset. |

## Verification

- `npm ci`, then `npm test` in `apps/console` for the changed suites.
- `node scripts/ci-local.mjs` in the worktree root (the gate).
- A read-only fetch of the live page is evidence for the "before" state only; this lane does
  not deploy.

## Result (2026-12-03)

- `apps/console`: 59 files, 617 tests pass, including the new ten-second fixture test and the
  rank-persistence test.
- `node scripts/ci-local.mjs`: `build and tests pass` (exit 0) on this worktree. The cold
  path of that script runs in a fresh `git worktree`; `apps/hosted` needs
  `npm ci --ignore-scripts` inside the app before its tests can find `@x402/hono` in a fresh
  checkout. That is the documented install gap, not a code break — with the app-local install,
  `apps/hosted` runs 379 tests green.

## The honest blocker

A stranger still cannot **join** after this lane: there is no public write path, no beacon
signer and no points rule for a first entry. The page will say that plainly instead of
implying otherwise. The persistence half of the done-when is proven for a player who *does*
have beacon points (the pure season model), not for a visitor who has no way to become one.
Making join real needs an authenticated write path, a signer and a points rule; that is a
separate lane, not a copy change.
