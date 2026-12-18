# #1107 — the three orphan lane branches

**Base:** `2f41390b` (`origin/main`, 2026-12-17), merged into the lane at `7d5f0966` (2026-12-18).
**Lane:** `lane/1107-rebase-and-merge-the-three-orphan-lane-branc`.
This lane does not push. The push identity merges it; the branches below are relanded on that branch, not on main.

## Disposition

| branch | original head | commits relanded | disposition |
|---|---|---|---|
| `lane-667` | `4edaf40f` | 4 | **landed on lane branch** — pass authorisation for the intel402 data endpoints |
| `lane/967-demand-gaps` | `51e896bc` | 1 | **landed on lane branch** — three unsold capabilities with their demand evidence |
| `lane/972-access-barriers` | `efb5ef16` | 1 | **landed on lane branch** — access barriers and cost to hold, by vertical |

None of the three is obsolete: all three files sets were still absent from `origin/main` on 2026-12-17, so each is
relanded rather than closed. Original branches are left untouched on origin.

### #667

Rebased cleanly except `apps/hosted/src/app.ts`. Main had gained the GLEIF resolver, the #719 pass web-service seams,
the #978 replay seam and (since the first rebase) the #1525 paid-path prevalidation middleware. The resolution keeps
all of them and adds `passSource` / `intel402Pass` beside them; the pass middleware still runs before the free tier
and the payment middleware, and the final gate exempts `intel402Pass`.

### #967

One commit, one conflict: main had added `<FacilitatorSettlingPanel>` exactly where the branch adds
`<DemandGapsSection>`. Both are kept. The branch predates #977's hostile-reader registry, so the three published
population totals are registered there and re-derive from `demand-gaps.generated.json`; `demand-gaps.test.ts` keeps
ownership of the matched zeros. The 2026-12-17 main merge also added newer registry entries in the same array and
changed `board-site.css` beside the `.board-demand-copy` block; both sides are kept in the merge commit.

### #972

The branch was a stack, not one lane: `#944` and a merge of `#968` sat beneath the access feature. `#968` is already
on main. `#944` is **not** on main — `price-label.ts` is absent — but the #972 commit does not use it. Its only
#944-dependent hunk was a `settlement-cost.ts` formatter swap, which is omitted here rather than resurrecting a
closed lane. The access feature is cherry-picked on its own. **#944 therefore remains unlanded; it is not part of
this row's scope and needs its own row if it is still wanted.**

## Merge with current `origin/main` (2026-12-18)

`origin/main` had advanced 242 commits since the first lane base (`ed078c39`). Merging it into the lane produced three
conflicts, all union resolutions:

- `apps/hosted/src/app.ts` — keep both `evaluatePrevalidationMiddleware` / `intel402SellerPrevalidationMiddleware`
  (main) and the #667 pass imports; the middleware order in the merged file keeps replay → prevalidation → quota →
  receipt/settlement → pass/free gate.
- `apps/console/tests/hostile-reader.test.ts` — keep both the #967 demand-gap population entries and main's newer
  count entries.
- `apps/console/src/app/board-site/board-site.css` — keep both `.board-demand-copy` (#967) and main's added
  media/footer styles.

No conflict remains; the merge commit is `7d5f0966`.

## Row state

The store has #667, #967 and #972 as `failed` (checked 2026-12-18 via `loop.row_state()`). That is a movable state
(`failed -> queued` is legal for `cos`/`master`); none is `pushed` without a close, which was the state no lane could
move. Their content lands through #1107, so they should not be re-claimed. The lane does not close them: the state
machine has no `failed -> closed` edge, and this lane does not push. The done-when's "merged into main with CI green"
half is therefore executed by the push identity after this branch is proposed and merged; the lane's deliverable is
the rebased, conflict-resolved branch with green checks.

## Checks (2026-12-18, `7d5f0966` + merge resolution)

- root `npm run build` — exit 0 (required before `typecheck`: package `dist/` is gitignored)
- root `npm run typecheck` — exit 0
- root `npm test` — exit 0 (743 pass, 2 skip across the workspaces)
- `apps/console` `npx vitest run` — 2238 pass, 1 skip, exit 0
- `apps/hosted` `npm run typecheck` — exit 0; `npm test` — 536 pass, 14 skip, exit 0
- `apps/vouchguard` `npm test` — 140 pass, exit 0; `npm run typecheck` — exit 0
- `node scripts/check-board-site.mjs`, `node scripts/gen-demand-gaps.mjs --check`,
  `node scripts/check-wallet-noun.mjs` — exit 0
- Tests and screenshots were run with a writable `TMPDIR` (`artefacts/tmp`) because this container's default
  `/work/tmp` is not writable by the sandbox; the earlier `EACCES` failures were environmental, not suite failures.

## Vision pass (rule 42)

Screenshots at 1624x1050 and 390x844 are in `artefacts/vision/` — the original pass in `before/` and `after/`, and a
fresh re-shoot of the merged tree on 2026-12-18 in `after-1107/` (access-barriers and a demand-gaps fixture at both
widths). DOM measurement on the merged tree reports no horizontal overflow (`scrollWidth == clientWidth`) at either
width and no page errors.

**Fresh model review blocked:** on 2026-12-18 the OpenGateway call returned HTTP 402 ("your account has no available
balance; the API key is suspended for billing") for `google/gemini-3-flash-preview`,
`z-ai/glm-5.3-flash-ultrafast` and `deepseek/deepseek-v4.1-flash-eco`. No fresh model answer is claimed; the evidence
below is the 2026-12-14 pass on the same components (file list and CSS unchanged in this merge).

**Before** (gemini, access barriers): "Text overflowing its container and clipping … mid-word truncation … the word
'licence' appears to be cut off." Measured: wrapper 730px, table 1236px.

**After** (gemini, 2026-12-14): "no visual defects found" at both sizes.

**Before** (gemini, demand cards): "the word 'published' … is truncated/wrapped incorrectly … it appears as
'publish' on one line and 'ed' on the next." Measured: the card prose inherited `.board-route { word-break:
break-all }`.

**After** (gemini, 2026-12-14): mid-word truncation is gone. The remaining notes are the fixture's global site header
(the real page uses `BoardSiteHeader`) and a contrast claim measured at 17:1 (`#eceef4` on `#07080b`), so they are
not defects in this component.

**Second opinion** (rule 43): only gemini answered the scope question ("land #972 alone"); on 2026-12-14
`z-ai/glm-5.3-flash-ultrafast` returned HTTP 404 and `deepseek/deepseek-v4.1-flash-ultrafast` returned 401 for
images. The counter-argument that dropping #944 could hide a dependency is answered by the full console and
access-barrier suites passing.
