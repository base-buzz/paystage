# Design gate and visual baselines (#1199)

UI work is not finished on a data test alone. Three checks run in CI:

1. **`node scripts/check-design.mjs`** — static design lint over the console UI:
   - a table cell over **40 characters** (a sentence belongs in prose, not a table cell);
   - an enum column (`gate`, `status`, `verdict`, `ease`, `result`, …) holding free prose;
   - the same absence sentence repeated in more than one panel;
   - a card with no title or no meta line;
   - body text below **12px** (labels and chips may be smaller);
   - an admin or property route without a committed baseline.

   Pre-existing debt is recorded in `scripts/design-baseline.json`; the floor only lowers. Fix an
   entry and delete it; a new or altered violation is not in the file and fails the build.

2. **`node scripts/check-visual.mjs`** — renders each route at **1624×1050** and **390×844** and
   compares it to the committed PNG in `docs/design/baselines/`. More than **2%** changed pixels (a
   channel delta above 16/255) fails; a missing route or baseline also fails. `--check-manifest`
   verifies the committed files without a browser.

3. **`node scripts/check-lane-brief-template.mjs`** — the lane brief template
   (`docs/runbooks/lane-brief-template.md`) must carry the UI checklist, so a UI lane cannot be
   briefed without the screenshot + two-model + baseline requirements.

## Routes covered

`scripts/visual-routes.mjs` derives the list from the App Router: every admin route (the `(admin)`
group plus the admin `/signin` door) and every `paystage.xyz` route. Routes owned by the other
properties served by the same Worker (`402board.com`, `the402pump.fun`) are out of this baseline.
Dynamic segments use stable samples (`/prospects/example.com`, `/backlog/courts-dockets`,
`/m/vch-demo`, `/v/vch-demo`).

## Regenerating

```sh
# capture all 116 images (needs a build: npm run build in apps/console, and Chromium/Chrome)
npm run visual:update
# or capture just a changed route while iterating
node scripts/visual-baselines.mjs --route admin-prospects --out artefacts/visual-current
node scripts/check-visual.mjs --captures artefacts/visual-current
```

The capture uses the deterministic fixture `scripts/fixtures/visual-prospects.json` behind a mock
PostgREST and a signed fixture SIWE session, so two runs see the same rows. Compare after every UI
change; commit the regenerated PNGs with the change that moved them.

## Known route anomaly on main

The admin host's `/` is also declared by `apps/console/src/app/page.tsx` (the public landing page),
so Next resolves the duplicate root to the public page and `(admin)/page.tsx` is unreachable while
`next build` warns about copying its traced files. The `admin-root` baseline records what the server
actually serves today rather than a hand-made dashboard screenshot; fixing the duplicate route is a
separate admin-shell change.
