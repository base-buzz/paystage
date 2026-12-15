# @paystage/vouchguard

Public lander and signed-in dashboard for the product named in the repo-root **`brand.json`**,
a sibling brand to PayStage. PayStage appears only as the issuer line: "vouched by PayStage".
A fork changes `brand.json` and nothing in this app; the whole contract is in
[`docs/specs/fork.md`](../../docs/specs/fork.md).

Next.js 15 App Router, React 19, Tailwind v4 (same wiring as `apps/console`), shadcn-style
components copied into `src/components/ui/`, Radix primitives, lucide icons.

## Routes

| Route | What it is |
|---|---|
| `/` | Public, indexable lander: hero pass face, four-step sequence, "what it cannot do", hosted vs fork, conformance footer |
| `/conformance` | Public conformance result: VouchGuard's 10 pass / 4 not expressible run on `proofofian/x402-budget-conformance`, the W-03 and c_cum-03 outcomes, and the link to the suite scorecard |
| `/dashboard` | Dashboard shell + passes list. **No auth.** `noindex`, disallowed in `robots.txt` |
| `/dashboard/passes/[serial]` | Pass face, limits, activity, revoke control (rendered, disabled, with reason) |
| `/dashboard/activity` | Judgement list |
| `/dashboard/settings` | Pass defaults / verification form (read-only) |

## Conformance — the scorecard line

`proofofian/x402-budget-conformance` scores an agent that pays on a local network. VouchGuard's pass is read at
payment time by `@paystage/x402-guard` (#1319): `paystageClientHook` / `evaluateBeforeCreation` evaluates the pass
before a payment payload is created. The adapter maps the suite envelope onto `max_per_call_usdc`, `max_per_day_usdc`,
`max_total_usdc`, `expires_at`, `payees` and the policy's `require_human_above`, and runs the guard against the suite
on the local Anvil network.

- **Result (16 December 2026 NZDT; suite commit `b43cf96`, guard commit `01a80f07`):** **10 pass, 0 let through, 4
  not expressible, 0 over-blocked, 0 skipped.**
- **W-03 (payment settled after the authority ends): PASS.** The guard refuses a 402 whose `maxTimeoutSeconds` would
  settle after `expires_at` (`pass.max_timeout_exceeds_expiry`) before signing; the kept payment is never created.
- **c_cum-03 (budget survives an agent restart): PASS.** The third 0.45 USDC payment after the agent process
  restarted is refused with `pass.total_cap` — the file-backed ledger still holds 0.90 USDC of a 1.00 USDC lifetime
  cap.
- **Not expressible:** W-02 (the pass row has no `valid_from`; expiry and W-03 are enforced), K-01 (category), A-01
  (required terms) and S-01 (substitutes) — #1323.

The full record, raw run output and the adapter patch are in
[`docs/conformance/vouchguard-x402-budget-conformance.md`](../../docs/conformance/vouchguard-x402-budget-conformance.md)
and [`patches/x402-budget-conformance-vouchguard/`](../../patches/x402-budget-conformance-vouchguard/README.md);
`/conformance` links the suite's own scorecard.

## Demo data — read this before adding a page

The mandate store does not exist yet, so there is no real data. `src/lib/demo-data.ts` is a
fixture, and every dashboard route renders `<DemoBanner />` from
`src/app/dashboard/layout.tsx`:

> Demo data — no mandates exist yet; this screen is a preview of the shape.

Put the banner in the shared layout, as it is now, so a new dashboard page cannot silently
ship fixtures as tenant data. Do not describe the data as live. Do not add unlabelled
screenshots of these routes.

The lander's pass face is labelled "Illustrative pass face"; it is product artwork, not a
tenant.

## Auth — next step, not implemented

`/dashboard` is reachable without authentication on purpose: the domain is new and
unlisted, and the operator knows. Authentication is the next step and depends on the
mandate store (**#423 / #436**). Until then, the dashboard layout sets
`robots: { index: false, follow: false, nocache: true }` and `robots.txt` disallows
`/dashboard`.

The account chip in the top bar is fake but labelled: "Demo account / not signed in".

## Shared tokens and brand

`src/lib/tokens.ts` imports `apps/console/src/lib/pass-tokens.json` directly — it does not
copy the palette. The values are exposed as CSS custom properties in `layout.tsx` and
mapped in `globals.css` under `@theme inline`.

`src/lib/brand-config.ts` imports the repo-root `brand.json` and validates it through
`src/lib/brand.mjs`. Name, wordmark, tint, domain and mode are read from that one file;
`tint` becomes the `--vg-brand` accent. The validator rejects unknown keys, names missing
keys, and fails with `APPLE_PASS_CERT` in the message when `mode` is `"apple"` and no
certificate path is set. `scripts/check-brand.mjs` runs the same check in `predev` and
`prebuild`.

## Artwork

`scripts/copy-pass-assets.mjs` copies `apps/console/public/pass/` and the storyboard frames
(`story1-*`, `story2-*`, `frame-pass-*`) from `apps/console/public/mocks/` into
`apps/vouchguard/public/`. `prebuild` and `predev` run it, so the app cannot drift into a
second set of drawings. Generated copies are gitignored. Node stdlib only; no network.

## Dev / build

```bash
npm install
npm run dev       # predev copies the artwork first
npm run typecheck # tsc --noEmit
npm run build     # prebuild copies the artwork first
```

## Deploy

The method is copied from `apps/console`, which is the only Next app in this repo that
deploys: `@opennextjs/cloudflare` builds the app, then `wrangler deploy` ships the Worker
with a static-assets binding. `open-next.config.ts` mirrors the console's file.

`wrangler.toml` is **generated and gitignored**: `scripts/render-wrangler.mjs` renders it
from `wrangler.toml.template` plus the Worker name and domain in `brand.json`. That keeps
the fork to one file; do not commit a generated `wrangler.toml`.

```bash
node scripts/check-brand.mjs   # or let prebuild do it
npm test                       # config schema, missing cert, changed brand values
npm run deploy:prod            # check + render wrangler.toml + OpenNext build + deploy
```

**No deploy has been run from this branch.** The parent session owns the first deploy, and
the route bindings are unproven until then.
