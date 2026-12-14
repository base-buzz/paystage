# #1107 — the three orphan lane branches

**Base:** `ed078c39` (`origin/main`, 2026-12-14). **Lane:** `lane/1107-rebase-and-merge-the-three-orphan-lane-branc`.
This lane does not push. The push identity merges it; the branches below are relanded on that branch, not on main.

## Disposition

| branch | original head | commits relanded | disposition |
|---|---|---|---|
| `lane-667` | `4edaf40f` | 4 | **landed** — pass authorisation for the intel402 data endpoints |
| `lane/967-demand-gaps` | `51e896bc` | 1 | **landed** — three unsold capabilities with their demand evidence |
| `lane/972-access-barriers` | `efb5ef16` | 1 | **landed** — access barriers and cost to hold, by vertical |

### #667

Rebased cleanly except `apps/hosted/src/app.ts`. Main had gained the GLEIF resolver (#…), the
#719 pass web-service seams and the #978 replay seam after the branch was cut. The resolution keeps
all of them and adds `passSource` / `intel402Pass` beside them; the pass middleware still runs
before the free tier and the payment middleware, and the final gate exempts `intel402Pass`.

### #967

One commit, one conflict: main had added `<FacilitatorSettlingPanel>` exactly where the branch
adds `<DemandGapsSection>`. Both are kept. The branch predates #977's hostile-reader registry, so
the three published population totals are registered there and re-derive from
`demand-gaps.generated.json`; `demand-gaps.test.ts` keeps ownership of the matched zeros.

### #972

The branch was a stack, not one lane: `#944` and a merge of `#968` sat beneath the access feature.
`#968` is already on main. `#944` is **not** on main — `price-label.ts` is absent — but the #972
commit does not use it. Its only #944-dependent hunk was a `settlement-cost.ts` formatter swap,
which is omitted here rather than resurrecting a closed lane. The access feature is cherry-picked
on its own. **#944 therefore remains unlanded; it is not part of this row's scope and needs its own
row if it is still wanted.**

## Row state

The store has #667, #967 and #972 as `failed`. That is a movable state (`failed -> queued` is legal
for `cos`/`master`); none is `pushed` without a close, which was the state no lane could move. Their
content lands through #1107, so they should not be re-claimed. The lane does not close them: the
state machine has no `failed -> closed` edge, and this lane does not push.

## Checks

- root `npm run typecheck` — exit 0
- root `npm test` — exit 0
- `apps/console` `vitest run --exclude tests/loop-board.test.ts` — 1729 pass, 1 skip, exit 0
- `apps/hosted` `npm test` — 493 pass, 14 skip; `npm run typecheck` — exit 0
- `apps/vouchguard` `npm test` and `npm run typecheck` — exit 0
- `node scripts/check-board-site.mjs`, its test, `check-wallet-noun.mjs`,
  `gen-demand-gaps.mjs --check` — exit 0
- `apps/console` `tsc --noEmit` is red on `origin/main` for `apexcharts` / `react-apexcharts`
  (imported by `charts/AreaLine.tsx` and absent from `package.json`) and `ws` typings; no error is
  in a file this lane touches. The same missing dependencies fail `next build`, so the pages were
  rendered with `next dev`.
- `loop-board.test.ts` fails on `origin/main` too: the committed closure count is 668 and the live
  `/work/ops` snapshot has 709 closed rows. CI skips it when the snapshot is absent.

## Vision pass (rule 42)

Screenshots at 1624x1050 and 390x844 are in the lane's `artefacts/vision/` directory. Only
`google/gemini-3-flash-preview` answered; `z-ai/glm-5.3-flash-ultrafast` returned HTTP 404 and
`deepseek/deepseek-v4.1-flash-ultrafast` is not an image route on this key.

**Before** (gemini, access barriers): "Text overflowing its container and clipping … mid-word
truncation … the word 'licence' appears to be cut off." Measured: wrapper 730px, table 1236px.

**After** (gemini): "no visual defects found" at both sizes.

**Before** (gemini, demand cards): "the word 'published' … is truncated/wrapped incorrectly …
it appears as 'publish' on one line and 'ed' on the next." Measured: the card prose inherited
`.board-route { word-break: break-all }`.

**After** (gemini): mid-word truncation is gone. The remaining notes are the fixture's global
site header (the real page uses `BoardSiteHeader`) and a contrast claim measured at 17:1
(`#eceef4` on `#07080b`), so they are not defects in this component.

**Second opinion** (rule 43): only gemini answered the scope question ("land #972 alone"),
with the counter-argument that dropping #944 could hide a dependency. The full console suite and
the access-barrier tests are the evidence against that counter-argument.
