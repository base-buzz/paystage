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
| `/dashboard` | Dashboard shell + passes list. **No auth.** `noindex`, disallowed in `robots.txt` |
| `/dashboard/passes/[serial]` | Stored pass detail: limits, expiry, payees, and **Add to Apple Wallet** when the card can be built |
| `/dashboard/passes/[serial]/pkpass` | The signed `.pkpass` download (`application/vnd.apple.pkpass`), owner-scoped |
| `/dashboard/activity` | Judgement list |
| `/dashboard/settings` | Pass defaults / verification form (read-only) |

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

## Auth — two doors, one dashboard

`/dashboard` is reachable without authentication on purpose: a stranger should be able to see the shape before making an
account. Signed in, the page lists only the passes that identity owns. There are two doors:

- **Email magic link** (`vg_session`) — Supabase Auth over REST; the address is only stored as a salted hash.
- **Wallet (SIWE)** (`vg_siwe_session`) — a wallet that owns a pass signs a five-minute, single-use nonce. The message
  must name this host and Base (chain id 8453); a wrong domain, an expired nonce, a replay or an invalid signature is
  refused with a named reason. The owner is stored as CAIP-10 `eip155:8453:0x…` beside `owner_id`; the additive DDL and
  the two `security definer` lookups are in [`docs/specs/vouchguard-passes.md`](../../docs/specs/vouchguard-passes.md).

Wallet sign-in needs `VOUCHGUARD_SIWE_SESSION_SECRET` (a random string of at least 32 bytes is enough). Without it the
wallet button is replaced by a named, closed state and the email link still works. The SIWE primitive is shared with the
console (`@paystage/siwe`); only the cookie names and secret are VouchGuard's own.

The dashboard layout sets `robots: { index: false, follow: false, nocache: true }` and `robots.txt` disallows
`/dashboard`.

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

`@paystage/pass` is a `file:` dependency and its `main` is `dist/`. Build it once (or use the repo-root
`npm run build`, which does it in workspace order) before typechecking, testing or building this app:

```bash
npm run build -w @paystage/pass   # from the repo root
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

## Apple Wallet signing (#1036)

Issuing a pass records a row in `vouchguard_passes`; the `.pkpass` is built **in the download route's
request path**, from that row, by `@paystage/pass`. The app does not carry a signing script beside it.

The certificate reaches the Worker as **secrets**, never as a committed file. All four are required; if any
is absent the route answers `503` with the missing names and the page keeps saying `card=unavailable` — it
never returns a fabricated or unsigned pass.

| Secret | Value |
|---|---|
| `APPLE_PASS_P12_BASE64` | The Pass Type ID `.p12`, base64 (one line, no newlines) |
| `APPLE_PASS_P12_PASSWORD` | The `.p12` password |
| `APPLE_PASS_TYPE_ID` | `pass.app.vouchguard` |
| `APPLE_TEAM_ID` | `ZRQ9JYR5S2` |

Local development — a `.dev.vars` file (gitignored) in `apps/vouchguard/`:

```bash
APPLE_PASS_P12_BASE64=...        # base64 -w0 of the .p12
APPLE_PASS_P12_PASSWORD=...
APPLE_PASS_TYPE_ID=pass.app.vouchguard
APPLE_TEAM_ID=ZRQ9JYR5S2
```

Production — set each one on the deployed Worker. `wrangler` prompts for the value:

```bash
cd apps/vouchguard
npx wrangler secret put APPLE_PASS_P12_BASE64
npx wrangler secret put APPLE_PASS_P12_PASSWORD
npx wrangler secret put APPLE_PASS_TYPE_ID
npx wrangler secret put APPLE_TEAM_ID
```

Wallet sign-in has its own HMAC key, separate from the console's `SIWE_SESSION_SECRET`:

```bash
npx wrangler secret put VOUCHGUARD_SIWE_SESSION_SECRET
```

The deploy workflow ships it from the repository secret of the same name when that secret exists; when it does not, the
wallet door is closed by name and the email link is unaffected.

**Apple's WWDR G4 intermediate is not a secret and is not set here.** It is embedded in `@paystage/pass`
(`packages/pass/src/wwdr.ts`, public download from
<https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer>) and added to the PKCS#7 chain, so a phone can
build the chain without a file on the Worker. The package's tests pin its SHA-256 and SHA-1 fingerprints.

The pass content is a `storeCard`: the serial is the row id, the QR is `https://paystage.xyz/m/<serial>` and
`altText` is the same serial, the limits are `max_per_call_usdc` / `max_per_day_usdc`, `expirationDate` is the
row's `expires_at`, and a row with `revoked_at` is emitted with `voided: true` rather than presented as fresh.

The app passes the pass images in as bytes from `src/lib/pass-assets.generated.ts` (generated from
`packages/pass/assets/` by `scripts/gen-pass-assets.mjs`), because a Worker has no filesystem at request time.
Do not edit the generated module; `predev`, `prebuild` and the deploy scripts regenerate it.

### Verifying a card locally

```bash
# The fixture tests sign with a throwaway self-signed certificate; the real certificate is only in the vault.
cd apps/vouchguard && npm test
```
