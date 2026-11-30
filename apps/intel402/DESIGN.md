# intel402 — design direction

The direction is the assay-office proposal from `/work/ops/proposals/intel402-redesign/`: the site is an assay office, not documentation, so the home page and the priced route pages put a **certificate** at the centre — a serif claim, mono data, plain-words lines under each entry, and the fingerprint glyph inside scanner brackets — on the family paper/stone/ink palette taken from `proposals/brand/tokens.css`, with every token and mark copied into this directory so a deploy never reads `proposals/`. The facts that must survive the redesign are the ones the site is honest because of: **1,239 origins covered**, **96 of 100 answered a v2 challenge**, **last sweep 2026-11-29**, **0 external callers as of 2026-11-29**, the three routes and their flat prices (**seller $0.02 / category $0.03 / cost $0.01**, first 100 calls free, no volume tiers), **USDC on Base via x402 with no account and no API key**, the request/response field shapes as placeholders rather than live answers, the explicit **"not a safety verdict and not advice"** limit, and — non-negotiable on every page that prices a route — the sentence that **the three routes are specified, not deployed, and no payment should be sent**; no invented sellers, volumes, or percentages may enter the certificate to make it look busier.

## Baseline

`node scripts/check-intel402-site.mjs` before any change (2026-11-30):

```
intel402-site: 11 HTML pages, 10 required, 165 internal links, 10 price-bearing pages
  prices: /v1/intel/seller $0.02 · /v1/intel/category $0.03 · /v1/intel/cost $0.01
  not-live sentence: present on 10/10 required pages
intel402-site: pages, links, prices, honesty strip and machine files agree (no network).
```
