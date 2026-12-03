# Arena provenance (#654) — a label on every settlement, a composition on every rank

Status: planned 2026-12-03. Points only; no prize, no payout, no eligibility rule.

## The rule

A settlement is `external`, `self-funded` or `unknown`. The label records **who paid**, never
why, and it never gates anything:

- points are identical for both labels;
- the badge, the featured slot and every ladder are open to every player;
- no board filters, excludes or segregates a player by provenance.

What replaces exclusion is disclosure. Every place a rank appears it carries the composition
of the score behind it, so a reader can judge the split for themselves.

## Where a settlement's provenance comes from

Two inputs feed the arena, and both carry the same existing vocabulary from
`apps/console/src/lib/arena.ts` (moved to a dependency-free module so a client panel does not
bundle the 1.9 MB listings snapshot, and re-exported from `arena.ts` unchanged):

- **Market settlements** (`Settlement` from the events index) are labelled by
  `labelSettlement()`: `self-funded` when the payer is the payee or another payee the same
  seller controls, `external` otherwise, and `unknown` when the events row has no payer.
  This path already shipped and is not rebuilt here.
- **Arena score rows** (`BeaconRow` from `arena_beacons`) gain an optional
  `provenance` field. A row with `external` or `self-funded` is attributed to that side; a row
  with no field, or with a value outside the closed vocabulary, resolves to `unknown` — a zero
  would be a claim the index cannot back.

The `arena_beacons` table has no provenance column today; the write path that would set one
is out of this lane. Until it exists, live beacon rows resolve to `unknown`, and the ladders
say so rather than inventing an attribution.

## How it reaches a score

`buildSeasonRecords()` sums each player's valid beacon points **per label** into a `Split`
(`{ external, selfFunded, unknown }`, in points). `PlayerSeasonScore.points` is the total of
that split, so the invariant is exact:

```
splitTotal(score.split) === score.points
```

The split travels with the row through every derivation:

| Derivation | Split |
|---|---|
| `soloLadder` | the player's season split |
| `classLadders` | the same row, ranked inside its class |
| `leagueLadders` | the same row, ranked inside its band |
| `guildLadder` | the sum of the members' splits |
| `allTimeLadder` | the sum of the player's splits over every season record |

No ladder sorts, filters or ranks on the split. Points are the only order.

## The exact string every rank renders

`rankComposition(rank, points, split)` is the only formatter. Every solo, class, guild, league
and all-time row renders it as one text node:

```
#1 · 14,200 pts · 92% external / 8% self-funded
```

- points are grouped with `toLocaleString("en-US")`;
- the percentages come from `splitLabel()` and are rounded to whole percent;
- when nothing is attributable the split half is exactly
  `external unknown / self-funded unknown`, so an all-`unknown` rank reads
  `#1 · 100 pts · external unknown / self-funded unknown`;
- when only part of a score is attributable, the unattributed remainder is appended so two
  100%-looking percentages cannot hide it:
  `#1 · 40 pts · 100% external / 0% self-funded · 10 pts unknown`.

A rank without this composition is the defect this row exists to remove.

## The Market tab

The market panel (the `market` panel beside the ladders) states both figures and both
definitions, using the exported strings rather than a second vocabulary:

- `EXTERNAL_DEFINITION` — external means the payer address is not one the same seller controls;
- `SELF_FUNDED_DEFINITION` — self-funded means the payer address is one the same seller
  controls: a real transaction, recorded, never blocked and never called fake.

The panel already prints the external and self-funded dollar figures; the definitions are
added beside them.

## How we prove a fully self-funded player can win

A test builds season rows whose every point is labelled `self-funded`, alongside an external
player with fewer points, then asserts all four facts:

1. `soloLadder()` puts the self-funded player at rank `1`;
2. the row's split is `{ external: 0, selfFunded: <points>, unknown: 0 }` and sums to its points;
3. the rendered composition is exactly
   `#1 · <points> pts · 0% external / 100% self-funded`;
4. the same player also holds `#1` on their class and league board, and `allTimeLadder()`
   carries the same split.

Because no derivation filters on the label, the test cannot pass by a special self-funded
board — it wins on the one board everyone shares.

## Files

| File | Change |
|---|---|
| `apps/console/src/lib/arena-provenance.ts` | New, dependency-free `Provenance` / `Split` / `splitLabel` / `rankComposition` and the two definition strings. |
| `apps/console/src/lib/arena.ts` | Re-export the shared vocabulary and keep `labelSettlement()` / ledger derivations unchanged. |
| `apps/console/src/lib/arena-social.ts` | `BeaconRow.provenance`, `PlayerSeasonScore.split`, split on every ladder row and guild. |
| `apps/console/src/components/arena/ArenaSocialPanels.tsx` | Render `rankComposition()` on every rank. |
| `apps/console/src/components/arena/ArenaPanels.tsx` | Market panel states both figures and both definitions. |
| `apps/console/tests/arena-social.test.ts` | Split sums, every-ladder composition, self-funded #1, no-payout guard still green. |

No payout path is added: this lane adds no wallet, amount, destination or transfer field, and
the existing payout scan stays green.
