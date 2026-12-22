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
| `/verify` | Public seller check: enter a serial or the pass's QR link, see active/revoked/expired/unknown, limits, expiry and holder principal. No login; reads the same API `.well-known/vouchguard.json` names |
| `/dashboard` | Dashboard shell + passes list. **No auth.** `noindex`, disallowed in `robots.txt` |
| `/dashboard/passes/[serial]` | Stored pass detail: limits, expiry, payees, **Add to Apple Wallet** when the card can be built, and the owner-only **Revoke pass** control |
| `/dashboard/passes/[serial]/pkpass` | The signed `.pkpass` download (`application/vnd.apple.pkpass`), owner-scoped; a revoked row downloads as a voided card |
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

## Wallets

Apple Wallet only. The pass is a signed `.pkpass`, which Apple Wallet opens; Google Wallet, Samsung Wallet and
other wallet apps cannot hold this pass yet. The `/verify` page works in any phone browser, and the same line is
rendered on the lander and the verify page from `src/lib/wallet-support.ts`.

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

**Apple's WWDR G4 intermediate is not a secret and is not set here.** It is embedded in `@paystage/pass`
(`packages/pass/src/wwdr.ts`, public download from
<https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer>) and added to the PKCS#7 chain, so a phone can
build the chain without a file on the Worker. The package's tests pin its SHA-256 and SHA-1 fingerprints.

The pass content is a `storeCard`: the serial is the row's `mandate_serial` when it has one (the `vch_…`
verification id), otherwise the row id; the QR is `https://paystage.xyz/m/<serial>` and `altText` is the same
serial, `expirationDate` is the row's `expires_at`, and a row with `revoked_at` is emitted with `voided: true`
rather than presented as fresh. The native fields are `max_per_call_usdc` (the `UP TO` primary),
`max_per_day_usdc`, `max_total_usdc` (the lifetime cap, when present), `expires_at`, `allowed_networks` and the
named payees on the back — all formatted by `src/lib/pass-limits.ts`, the same function the dashboard uses, so
the card and the dashboard cannot disagree.

Issue the operator envelope (#1079) with the dashboard form's defaults: **50.00 USD lifetime / 30 days, 5.00
USD per call, 10.00 USD per 24h, expires 2027-01-12, revocable, treasury and x402 payees only, Base
(`eip155:8453`)**. Apply `sql/pass_limits.sql` and `sql/pass_mandate.sql` once before issuing so the new columns
and the owner-scoped update policy exist.

The dashboard's spend total, settled-call count and remaining headroom are computed on the server from
`public.events` (`src/lib/settlements.ts`). This base has no `events.mandate_serial`, so attribution is by
the pass's EVM payees; the page says so. Revoking writes `revoked_at`, and a hosted payment attempt that names
the pass (`vouchguard_pass`) returns `do_not_pay` with `accept.vouchguard_pass.revoked`.

## Issuing a pass from a signed mandate (#937)

`scripts/issue-vouchguard-pass.mjs` in the repo root is the issuance pipeline: it signs a mandate with the
issuer key, mints it through `POST /v1/mandate`, builds the `.pkpass` with the real Pass Type ID certificate,
and records the row. The artefact is built from the **same record mapping the download route uses**, so the
installed card and the dashboard show the same numbers. `--check <serial>` compares a local `.pkpass` to the
row (limits, payees, network, serial/QR, voided state) and fails on any disagreement; `--revoke <serial>` writes
`revoked_at` and rebuilds the card with `voided: true` without moving the first revocation time.

## Revoking a pass (#1306)

The detail page's **Revoke pass** button posts to the `revokePassAction` server action, which reads the session
itself (never an owner from the form), signs a revocation statement naming the pass serial, owner and revoke instant
(`src/lib/revocation.ts`), and writes `revoked_at` with an owner-scoped PATCH. Another owner's pass is a 404 and no PATCH
is sent; a repeated revoke returns the first timestamp and writes nothing; there is no un-revoke path. After the write the
Wallet web-service update tag moves (`src/lib/pass-updates.ts` → `pass_registrations.updated_tag`), so the next fetch can
see the change, and the next `.pkpass` download is a voided card.

The optional schema migration is `sql/pass_revocation.sql`: it adds `revocation_statement`, the owner-scoped UPDATE
policy and a trigger that refuses un-revoking. Without it the revoke still writes `revoked_at` (the app retries without
the new column); with it the signed statement and database-level terminal guard are present. The signing key reads
`VOUCHGUARD_REVOCATION_KEY`, falling back to `SIWE_SESSION_SECRET`, `VOUCHGUARD_EMAIL_SALT` and `SURVEY_IP_SALT`; a
wallet session's revoke uses `VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY` (already required for wallet issuing).

The app passes the pass images in as bytes from `src/lib/pass-assets.generated.ts` (generated from
`packages/pass/assets/` by `scripts/gen-pass-assets.mjs`), because a Worker has no filesystem at request time.
Do not edit the generated module; `predev`, `prebuild` and the deploy scripts regenerate it.

### Verifying a card locally

```bash
# The fixture tests sign with a throwaway self-signed certificate; the real certificate is only in the vault.
cd apps/vouchguard && npm test
```
