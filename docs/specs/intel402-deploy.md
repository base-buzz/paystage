# Publishing intel402.xyz

2026-12-01. **`intel402.xyz` is the canonical host** (the operator, 2026-12-01: *"its https://intel402.xyz/ that we have"*). `intel402.com` is not ours — it resolves
to AWS parking addresses outside the Cloudflare account and nothing there needs fixing.

## The problem, in one line

The site is **hand-published to a Pages project**, so the live copy drifts from the repository: `https://intel402.xyz/favicon.svg` serves a **24×24 ink fingerprint**
while `apps/intel402/favicon.svg` has been the **64×64 slate tile** since #604. Nothing in CI touches that property — it is the one of four whose deploy a
repository change cannot reach.

## Two ways to close it, both small

### 1 · Deploy Pages from CI (works today, needs one secret)

`.github/workflows/deploy-intel402-pages.yml` is **manual dispatch only** — deliberately, because the token in CI is Workers-scoped, and an automatic trigger would
fail on every push to `main` (that is what happened on 2026-11-30 and why the previous workflow was deleted). A manual job cannot make main red.

It needs a repository secret **`CLOUDFLARE_PAGES_TOKEN`** with **Workers:Edit + Pages:Edit**, plus `CLOUDFLARE_ACCOUNT_ID`. The workflow verifies the token before it
publishes and fails with *"needs Pages:Edit to publish"* rather than dying inside wrangler.

### 2 · Serve it from the console Worker (no new credential)

Everything for this path is already in the tree (`5d184fd`): `scripts/sync-intel402.mjs` copies the eleven pages into `apps/console/public/intel402-static`,
`next.config.ts` carries host-scoped rewrites, and `ci-local` fails when the copy is stale.

What blocks it is **DNS**: `intel402.xyz` still has the Pages project's records, so the Worker's `custom_domain` attach fails with *"Hostname already has externally
managed DNS records"* — and **a failed attach left the host down for eight minutes on 2026-12-01**, which is why the route was withdrawn rather than left in place.
Release the Pages custom domain and the route can go back in `apps/console/wrangler.toml`.

## What not to do

- **Do not redirect `.xyz` to `.com`.** That domain is not ours; a 301 into it is an outage with extra steps.
- **Do not add the Worker route before the Pages domain is released.** The attach fails, and the failure takes the host with it.
- **Do not hand-upload a fix.** That is how the tile drifted in the first place; the next change would drift again.
