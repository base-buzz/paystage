# Arena leagues and achievements (#645)

Status: planned 2026-12-03. Points only. No payout path, no prize language, no wallet read or write.

## The problem this closes

One global ladder is decided before the season starts: eight operators sit above $10k/week while
roughly 3,269 sit under $1/week, so the same eight names win every season. #636 shipped the
all-time tab, classes, guilds and the season reset. #645 adds the two pieces that make a season
worth entering:

1. **Three volume leagues**, each with its own board, so a newcomer competes against newcomers.
2. **Permanent achievements** for the finite discovery classes, so First Blood and Cartographer
   stop behaving like ladders that decay to zero once the directory is indexed.

The all-time tab already shipped in #636 and is **not rebuilt here**. It is read, exercised and
left alone; the new reset test asserts it does not move.

## League definition: volume bands first

The primary axis is a **volume band** over the only score the social layer holds: **season
points** credited by the signed daily beacon. No dollar figure, seller volume, wallet or
transaction amount is read to place a player — points are the unit, as in #636.

| League | Season points | Why it exists |
|---|---|---|
| **Micro** | 1–99 | A newcomer has a board they can top in their first days. |
| **Growth** | 100–999 | The middle of the ladder; the band most players pass through. |
| **Whale** | 1,000+ | The top band. Shipping the volume leaders into one room is the point. |

League membership is derived, not stored: `leagueForPoints(points)` maps a non-negative integer
to exactly one band, and a player with zero points is on no board (a zero is not a rank). Every
board ranks only players inside its band, so the Whale board cannot absorb the Micro board.

### Growth is a secondary cut, not a fourth page

The leagues tab has one toggle: **rank by volume** (default) or **rank by growth**. Growth is the
percentage change against the player's points in the previous season record. It re-sorts the same
three league boards in place; it is not a fourth league and not a fourth page. A player with no
previous season is marked `new` rather than given a fabricated percentage. The bands themselves
stay volume bands in both views — growth changes the order, never who is in which room.

## Achievement model

An achievement is **earned once and stays earned**. It is not a ranking column and it is not a
season score: no reset, no close and no new season can remove one.

```ts
interface ArenaAchievementInfo {
  id: "first-blood" | "cartographer";
  label: string;
  note: string;
  finite: true;          // a finite discovery event, not a repeatable task
}

interface AchievementAward {
  handle: string;
  achievement: ArenaAchievement;   // the id above
  earnedOn: string;                // UTC YYYY-MM-DD, the day the finite event happened
  evidence: string;                // the event a reader can check; never a destination or an amount
}
```

- **First Blood** — the first attributed settlement for a payee is a one-off event. It is awarded
  to the player who recorded it; it cannot be earned a second time and it cannot decay.
- **Cartographer** — mapping a seller, its payee and the network it accepts is finite: once the
  directory is indexed there is no new map to make. It is an achievement, not a ladder.

Awards live in a committed registry (`arena-achievements.ts`) keyed by handle, with the finite
event's date and an evidence line. There is no write path and no public form yet, exactly as the
class roster in #636 is a committed file today. The difference from a ladder is structural: ladders
are recomputed from season points on every read and therefore reset; awards are read as records and
therefore survive.

The class ladder keeps the repeatable classes (Prober, Settler, Fixer) and **drops Cartographer**,
the one finite class in that vocabulary. Cartographer remains a roster role (it still describes a
player) but is no longer a ranking column. First Blood remains on the board ticker as a settlement
event; it becomes an achievement on the arena, not a ladder.

## Season reset

`resetSeason(state, next)` closes the current season record and appends a new, empty one. It spreads
the existing state, so the optional award ledger is carried forward untouched rather than cleared.
Every new piece is derived from that shape differently on purpose:

| Surface | Source | At a reset |
|---|---|---|
| League boards | `leagueLadders(currentSeason)` | **Reset** — the current record is empty, so every board is empty and each player starts in Micro again. |
| All-time tab | `allTimeLadder(state)` over every record | **Unchanged** — the closed record keeps its points. |
| Achievements | `ARENA_ACHIEVEMENT_AWARDS` (records) | **Unchanged** — awards are not part of a season record. |

The reset test builds a state with points in every band and two awards, asserts all three surfaces,
calls `resetSeason()`, and asserts: all three league boards are empty, the all-time ladder is
byte-for-byte unchanged, and both awards are still earned by the same handles. That is one test,
three assertions, as the row requires.

## Files

| File | Change |
|---|---|
| `apps/console/src/lib/arena-social.ts` | League bands, growth cut, achievement definitions and derivations; mark Cartographer finite and exclude it from class ladders. |
| `apps/console/src/lib/arena-achievements.ts` | New. The committed award registry, starting empty; the only place an achievement is recorded. |
| `apps/console/src/components/arena/ArenaSocialPanels.tsx` | New `leagues` tab (three boards, volume/growth toggle), new `achievements` tab (permanent badges), Cartographer removed from the class ladders. |
| `apps/console/src/app/arena/page.tsx` | Pass the award registry into the social section; default tab becomes `leagues`. |
| `apps/console/src/app/arena/arena.css` | League board and achievement badge styles, reusing the measured pump.fun tokens. No restyle. |
| `apps/console/tests/arena-social.test.ts` | League banding, growth order, achievement permanence, the combined reset test, and the existing no-payout guard extended to the new files. |

No `.sql` change. No payout path, no prize string, no wallet field. The existing payout scan in
`arena-social.test.ts` is extended to scan the new registry and the new panel code.

## What stays missing after this lane

- A write path (table + authenticated route) for award claims and for guild/class membership.
- A verifiable-event checker for bounties and achievement evidence.
- A live read that proves a real player earned First Blood end to end; the registry shape is ready,
  the join path is still not shipped (#715).
