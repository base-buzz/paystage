# Board share cards (#606)

A share card is one seller's standing, stated exactly as the board states it, sized for a timeline
(1200×630) and carrying the 402board mark so every share links back. It contains four facts and one
date: the host's **rank** ("#1 today", or "unranked" never invented), its **24h attributed
settlements**, its **price band** (the same `priceBand()` the board uses), and the **board's date**
(`board.now`, printed in UTC), plus the 402board mark. A host with no attributed settlement says
*"no attributed settlements"* rather than showing rank 0 or an empty slot — that is a fact about our
index, not a verdict on the seller, and the card must not overstate.

The data comes from the same `readBoard()` the board page calls (`apps/console/src/lib/board.ts` →
`apps/console/src/lib/board-model.ts`): `board.rows` carries `rank`, `settlements`, `priceBand` and
`host`; `board.now` supplies the date. There is no second query and no cached copy, so the card
cannot disagree with the board at the moment it is drawn. If `readBoard()` fails, the card says the
index is unavailable instead of drawing zeros.
