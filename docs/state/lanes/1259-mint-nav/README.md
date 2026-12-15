# Lane #1259 — mint402's nav stays on mint402

## What changed

- `apps/console/src/lib/host-map.ts` is the middleware host map in one place. `SITE_NAV_OPT_IN` names the
  only hosts that serve the shared header (`paystage.xyz`/`www`, `mint402.xyz`/`www`). Every other host in
  the map — 402board, the402pump, Sift, the admin host, a future property — gets no shared header.
- `apps/console/src/app/layout.tsx` passes `siteNavForHost(host)`; `SiteHeader` has no default property.
- `apps/console/src/lib/site-nav.ts` gives each opted-in property its brand and links. mint402's nav is
  `How to mint` (`/#how`), `What it costs` (`/#cost`), `Minted list` (`/operators`), `Console` (`/console`),
  with the sole cross-host link a marked `PayStage` attribution (`by PayStage`).
- `apps/console/src/app/mint/page.tsx` now carries the `#how` and `#cost` anchors and a "What it costs"
  section: minting is free, no share of the endpoint price, and the recommended band comes from the
  committed advertised-price capture.
- `apps/console/src/lib/nav-host-check.ts` + `apps/console/scripts/check-host-nav.mjs` are the guard.
  It fetches `/` for every host in the middleware map and, for an opted-in host, every path its nav names
  (`/console`, `/operators`, `/lists`, `/glossary`, `/developers`, `/verify`). It reads the shared header's
  anchors on every host and, on mint402, every `<header>`/`<nav>` anchor on those pages, failing when one
  leaves the host unless it is the attested attribution. It also fails when an opted-in host has no shared
  header, is missing a configured destination, or a non-opted host renders the shared header.
- `apps/console/src/app/console/page.tsx` used to render a second `<header class="site-header">` with
  PayStage's brand and GitHub/npm links on every host that reached `/console` — two headers on
  paystage.xyz/console and a cross-host nav on mint402.xyz/console. Removed; the GitHub/npm links now live in
  the paystage-only header menu, and both `/console` and `/operators` are in the guard's page list.
- The live guard runs in `console-ci.yml` and `deploy-console.yml` after the build; the filter and the
  opt-in are covered by `apps/console/tests/host-nav.test.ts` (part of the console test suite).

## Evidence

`pre-fix-guard.txt` — guard run against HEAD's `SiteHeader.tsx` (old `navHref` rewriting every link to
`https://paystage.xyz…`), served by Next dev with Host headers. mint402 rendered **8** cross-host links
(the row's snapshot said 7/7; `/developers` was added to the primary nav after that snapshot). Every other
host passed, including 402board, the402pump, Sift and the admin host (no shared header).

`post-fix-guard-final.txt` — the final guard against the built app: 13 hosts, 20 pages pass. mint402 renders
6 shared-header links on `/`, `/operators` and `/console`: brand, four own surfaces, one attribution.

`mint402-rendered.html` — the rendered mint402 header, for the link list.

## Screenshots and vision review

Screenshots are viewport captures of the built app (`next start`) with a local one-hop proxy sending
`Host: mint402.xyz`, rendered by Playwright + the cached headless Chromium.

- `mint402-1624x1050.png`, `mint402-390x844.png` — final, after every review fix.
- `mint402-before-vision-*` — before the first model-named fixes (placeholder, attribution).
- `mint402-before-underline-*` — after the placeholder fix, before the attribution underline.
- `mint402-before-color-*` — after the underline, before the attribution link colour.

Preferred panel: GLM returned **HTTP 404** on our key (`vision-desktop-glm.txt`); the named DeepSeek fallback
returned **HTTP 401** (`vision-desktop-deepseek.txt`, `deepseek-ultrafast-401.txt`). The models that answered
were `google/gemini-3-flash-preview` and the model actually on the key, `deepseek/deepseek-v4.1-flash-eco`
(`opengateway-models.txt`).

Before fixes, both answering models named the same payout-address placeholder truncation on mobile; DeepSeek
also noted "PayStage" did not read as attribution ("no by/powered-by wording"). Fixed: placeholder shortened
to `0x… (optional)`, attribution becomes `by PayStage`, and the mint home's mobile top padding is clamped.
After that, Gemini saw no defects but DeepSeek still said the attribution did not read as a link; adding an
underline made Gemini confirm it and DeepSeek still say no, so the link now carries the mint accent colour
and underline. Final (`*-after3.txt`) both models report no visible defects and confirm this reads as a link.

## Commands

```
cd apps/console
npx tsc --noEmit
npx vitest run tests/host-nav.test.ts tests/site-links.test.ts tests/arena-deck.test.ts
npm test                         # 1 failure: loop-board artefact drift, pre-existing
npm run build
node --no-warnings scripts/check-host-nav.mjs
node --no-warnings scripts/check-host-nav.mjs --base http://127.0.0.1:35501
node scripts/ci-local.mjs        # see the final report for its result
```

The full console suite has one failure, unrelated to this lane: `loop-board.test.ts` expects the committed
`loop-board` closure (668) to match the current source (776); the generated artefact predates the source.

`scripts/ci-local.mjs` ran at code commit `b8b33d5c` (the final commit amends only the attribution CSS,
the final screenshots/reviews and this README) with `NPM_CONFIG_CACHE=/work/.npm-cache`, because the default
root-owned npm cache blocks `apps/console`'s clean install in this container. The cold run installed and
tested the console; its only failure was the pre-existing `loop-board` artefact drift. The run exited 1 on
pre-existing repo checks (`loop-board`, missing `docs/state` manifests, `docs/research/r57-chain-coverage.md`,
and others listed in the final report) — none is the host-nav guard. An earlier run at `e7b8c8fe` hit the
npm-cache install failure before the console suite.
