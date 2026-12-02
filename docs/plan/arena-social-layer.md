# Arena social layer (#636) — classes, guilds and the all-time tab

Status: planned 2026-12-02. No prizes, no payouts, points only.

## What this adds

The Arena already has one ladder derived from settled `events` rows. #636 adds the social
surface that keeps that ladder meaningful past week one:

- **classes** — `Prober`, `Settler`, `Cartographer`, `Fixer`. A player belongs to exactly one
  class, so a developer with no settled payments still has a ladder to lead.
- **guilds** — a player may belong to one guild. A guild's score is the sum of its members'
  season points; a member's points are never moved into the guild or deducted from the solo
  ladder.
- **all-time tab** — points summed over every season record, current and archived. A season
  reset closes the current record and appends a new one; no beacon row is deleted and the
  all-time ladder is derived from all records, so it cannot change at reset.
- **bounties** — scored tasks (a class, a title, a point value and the verifiable event that
  settles the claim). A bounty pays **points only**. There is no wallet address, amount,
  transfer or payout field anywhere in this layer.

## Files

| File | Change |
|---|---|
| `apps/console/src/lib/arena-social.ts` | New. Class/guild vocabulary, season and ladder types, pure derivations, season reset. |
| `apps/console/src/lib/arena-social-source.ts` | New. Reads signed-beacon points from `arena_beacons`, builds season records from the committed season windows and roster. |
| `apps/console/src/lib/arena-roster.ts` | New. The class/guild registry, initially empty; the only place a player is assigned a class or guild. |
| `apps/console/src/components/arena/ArenaSocialPanels.tsx` | New client component. Tabs: solo, class, guild, all-time; bounty catalogue below. |
| `apps/console/src/app/arena/page.tsx` | Read the social snapshot and pass it to the new section. |
| `apps/console/src/app/arena/arena.css` | Tab and ladder styles, reusing the measured pump.fun tokens. |
| `apps/console/tests/arena-social.test.ts` | New. Ladder arithmetic, guild sum, reset survival, and the payout-shaped-field guard. |

No `.sql` change: this reads the existing `arena_beacons` table. A future write path for class
or guild membership would need one, and that is called out as still missing below.

## Data shape

### Class

A closed union, never free text:

```ts
type ArenaClass = "prober" | "settler" | "cartographer" | "fixer";
```

`ARENA_CLASSES` carries the label and one-line description. The roster assigns a class; a
beacon row only carries `player`, `day`, `points`. A player with no roster entry is
**unranked** and appears on the solo ladder but on no class ladder, rather than being guessed
into one.

### Guild

A guild is a record derived from roster membership, not a separate scoring table:

```ts
interface GuildScore { name: string; points: number; members: number; rank: number; }
```

A player's `guild: string | null` is on the roster entry. Guild points are the sum of member
season points. Guilds with no members are not rendered; a player with no guild counts on the
solo and class ladders only.

### Season and points

```ts
interface BeaconRow { player: string; day: string; points: number; }        // existing table
interface PlayerSeasonScore { handle: string; points: number; class: ArenaClass | null; guild: string | null; }
interface SeasonRecord { id: string; name: string; startsOn: string; endsOn: string | null; scores: PlayerSeasonScore[]; }
```

Season windows are committed date ranges. A beacon day is assigned to a season by its UTC
`day`; anything outside a known window lands in a `pre-season` record so all-time still counts
it. Points are non-negative integers and are never derived from a wallet balance.

## How the all-time tab survives a season reset

The reset is an append, never a delete:

1. `resetSeason(state, next)` closes the current record (sets `endsOn`) and appends `next` as
   the current record. The old record and every point in it stay in `state.seasons`.
2. `allTimeLadder(state)` sums over **all** records in `state.seasons`; the season selector
   filters a *view*, it does not filter the all-time arithmetic.
3. The source groups every `arena_beacons` row by day into its season record on every read, so
   a reset changes the current season label, not the set of rows behind all-time.

Test `arena-social.test.ts` builds a state, computes the all-time ladder, calls
`resetSeason()` with a fresh empty season, and asserts the all-time ladder is byte-for-byte
unchanged while the solo season ladder is empty.

## No payout path

The guard is a test over the Arena source, not a convention:

- forbidden identifiers/strings in the new social, source, panel and beacon-route code:
  `payout`, `prize`, `withdraw`, `wallet`, `privateKey`, `mnemonic`, `seedPhrase`, `payTo`,
  `amountUsd`, `transfer`, `airdrop`;
- the social read path may only select from `arena_beacons` and may not call an insert,
  update or delete helper;
- a written sentence in the UI states that points are not money and the only wallet movement
  on the property is the settlement rail the market ledger already describes.

Comments are stripped before the scan so a comment explaining the rule does not fail it.

## Decisions

- Class and guild are **roster** facts, not beacon-payload fields. Extending the signed beacon
  claim would change a security-sensitive format for a cosmetic label; the roster is the
  smallest change that makes class/guild real.
- Bounties pay points only. No field in this layer can name a destination address or an amount.
- A player with no class is unranked, not defaulted to `Prober`: a default would put a new
  player on a ladder they did not choose.

## Still missing after this lane

- A write path (SQL table + authenticated route) for class/guild membership; the roster is a
  committed file today.
- A distinct `arena_bounty_claims` table and the verifiable-event checker for claims.
- The season winner / featured-slot announcement and badge, which the row reserves for the
  end-of-season operation.
