# Design gate and visual baselines (#1199)

UI work is not finished on a data test alone. Three checks enforce the rendered half:

1. **`node scripts/check-design.mjs`** — static design lint over the console UI:
   - a table cell over **40 characters** (a sentence belongs in prose, not a table cell);
   - an enum column (`gate`, `status`, `verdict`, `ease`, `result`, …) holding free prose;
   - the same absence sentence repeated in more than one panel;
   - a card with no title or no meta line;
   - body text below **12px** (labels, chips and meta may be smaller; `text-xs` is 12px and allowed).

   Pre-existing debt is recorded in `scripts/design-baseline.json`; the floor only lowers. Fix an
   entry and delete it; a new or altered violation is not in the file and fails the build.

2. **`node scripts/check-visual.mjs`** — renders each route at **1624×1050** and **390×844** and
   compares it to the committed PNG under `apps/console/tests/visual-baselines/`. More than **2%**
   changed pixels (a channel delta above 16/255) fails; a missing route or baseline also fails.
   `--check-manifest` validates the route/viewport coverage without a browser, and reports any
   uncommitted image as **UNVERIFIED** rather than passing it.

   **Status of the committed baselines:** the manifest lists all 90 admin and `paystage.xyz` property
   routes and the 180 PNG names, but **the PNGs are not committed** — the lane that added the gate
   had no Chromium or Playwright. The pixel comparison is therefore UNVERIFIED until a
   browser-enabled lane runs `node scripts/check-visual.mjs --update`. Do not treat a green
   `--check-manifest` as a visual pass.

3. **`node scripts/check-lane-brief-template.mjs`** — the lane brief checklist
   (`docs/runbooks/lane-brief-ui-checklist.md`) must carry the UI checklist, so a UI lane cannot be
   briefed without the screenshot + two-model + lint + baseline requirements.

## Routes covered

`scripts/visual-routes.mjs` derives the list from the App Router: every admin route (the `(admin)`
group plus the admin `/signin` door) and every `paystage.xyz` route. Routes owned by the other
properties served by the same Worker (`402board.com`, `the402pump.fun`, `intel402.xyz`, `mint402.xyz`)
are out of this baseline. The admin host's `/` is a middleware rewrite to `/dashboard`, so it is
listed as `admin-root`. Dynamic segments use stable samples (`/prospects/example.com`,
`/backlog/courts-dockets`, `/m/vch-demo`, `/v/vch-demo`, `/mint/11111111-1111-4111-8111-111111111111`,
and `/documents/docs/plan/master-plan.md`).

## Regenerating

```sh
# capture every image (needs a build: npm run build in apps/console, and Chromium/Chrome)
npm run visual:update
# or capture just a changed route while iterating
node scripts/visual-baselines.mjs --route admin-prospects --out artefacts/visual-current
node scripts/check-visual.mjs --captures artefacts/visual-current
```

The capture uses the deterministic fixture `scripts/fixtures/visual-prospects.json` behind a mock
PostgREST and a signed fixture SIWE session, so two runs see the same rows. Compare after every UI
change; commit the regenerated PNGs with the change that moved them.

## Admin root

`apps/console/src/app/(admin)/dashboard/page.tsx` is the admin dashboard; the middleware rewrites
`admin.paystage.xyz/` to `/dashboard`. The `admin-root` baseline records the served rewrite, not a
hand-made copy.
