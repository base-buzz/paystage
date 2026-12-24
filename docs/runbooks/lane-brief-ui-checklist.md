# Lane brief — UI checklist (#1199)

This is the checklist every lane brief must carry, and the one a UI lane answers before it reports.
`bin/lane-spawn.mjs` (ops) writes the generated `BRIEF.md`; `node scripts/check-lane-brief-template.mjs`
refuses a brief that drops any item below. A lane cannot be briefed without this checklist, and a
UI lane cannot report without a rendered look: the builder does not certify its own design.

## Required brief text

Every generated brief includes this section verbatim (the sizes, both models and the two checks are
the enforcement, not a label):

> ## UI checklist — every lane answers this before its report
>
> Every UI lane attaches a 1624x1050 and a 390x844 screenshot to its report and names what a stranger would see at a glance. A lane cannot be briefed without this checklist.
>
> - [ ] Attach a **1624×1050** and a **390×844** screenshot rendered from this worktree (artefacts in `/work/.wt/${lane}/artefacts/`, never `/tmp`).
> - [ ] Name in one sentence what a stranger would see at a glance.
> - [ ] Send each screenshot to both `google/gemini-3-flash-preview` and `z-ai/glm-5.3-flash-ultrafast` through the gateway and quote both before/after.
> - [ ] Run `node scripts/check-design.mjs` and `node scripts/check-visual.mjs` — a pixel diff above 2% breaks the build.
> - [ ] Fix every visual defect they name, re-shoot, and re-run both models.

## The checklist in full

- [ ] Attaches a **1624×1050** and a **390×844** screenshot of every route the lane changed, rendered
      from this worktree into `artefacts/` (never `/tmp`). `ADMIN_FIXTURES=1` renders the admin tabs
      without a live session; a public property route renders against fixtures or the local server.
- [ ] Names **what a stranger would see at a glance** in one sentence — not what the code does.
- [ ] Sends each screenshot to **two** vision models, `google/gemini-3-flash-preview` and
      `z-ai/glm-5.3-flash-ultrafast`, through the gateway (`bin/with-secret OPENGATEWAY_KEY`,
      `POST https://apis.opengateway.ai/v1/chat/completions` with a base64 `image_url`), asking for
      every visual defect: clipping, mid-word truncation, repeated empty cards, misaligned columns,
      text overflowing its container. If a named model returns 404, add
      `deepseek/deepseek-v4.1-flash-ultrafast` (or the documented fallback) and say which answered.
- [ ] Quotes **both** models before and after in the report; disagreement is the finding, never averaged.
- [ ] **Fixes every visual defect they name**, re-shoots at both sizes, and re-runs both models.
- [ ] Runs `node scripts/check-design.mjs` and it passes (table cells ≤ 40 chars, enum columns hold
      enums, no absence sentence in more than one panel, every card has a title and meta, body text
      ≥ 12px).
- [ ] Runs `node scripts/check-visual.mjs` (or `--check-manifest` when the lane has no browser) and
      the committed baseline diff is **below 2%**. A new or changed route needs its baseline captured
      in a browser-enabled lane.
- [ ] Cannot render it? Says so and renders against fixtures; "I could not see it" is a valid report;
      "it looks fine" from a lane that never looked is not.

## Why the builder does not certify its own design

The admin Queue tab and the deck both passed their own acceptance lists while looking wrong. The
lane reads its intent; a vision model reads the pixels, and two models find different defects. The
static lint and the committed visual baseline make the mechanical half of that review a build gate
(`scripts/check-design.mjs`, `scripts/check-visual.mjs`), and the two-model screenshot review covers
what a lint cannot see.

## Wire-up

- `scripts/check-design.mjs` reads `apps/console/src/**/*.tsx` and `.ts`, plus `.css` under the same
  tree, and fails on the five rules. Pre-existing debt is recorded once in
  `scripts/design-baseline.json`; the floor only lowers.
- `scripts/check-visual.mjs` derives every admin route and every `paystage.xyz` property route from
  the App Router (`scripts/visual-routes.mjs`), reads
  `apps/console/tests/visual-baselines/manifest.json`, and compares 1624×1050 and 390×844 captures.
  A pixel diff above **2%** breaks the build. The committed PNGs are required before that comparison
  can run; a lane without a browser reports the missing images as **UNVERIFIED** in the manifest.
- `scripts/check-lane-brief-template.mjs` validates this file and any generated `BRIEF.md` passed
  on the command line.
