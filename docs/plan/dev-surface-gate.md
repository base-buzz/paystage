# Dev-surface gate (#682)

2026-12-03. The operator's decision, 2026-12-02: the dev pages **should not be public now**.
This plan records the paths, the reused session, the effect on our own checks, and the rule
that makes a new dev page private without anyone editing a route list.

**Update 2026-12-13 (#1068): `/backlog`, `/manifest` and `/mocks` moved to
`admin.paystage.xyz`.** They keep their code and their prefix rule; the host changes. On the
admin host they are private behind the same SIWE session and allowlist as the dashboard. On
`paystage.xyz` — and every other known public property host — they answer **404**, not 401:
a 401 announces that the path exists, and an operator instrument should not be discoverable
from the marketing domain at all. `DEV_ROOTS` is now empty; the moved roots live in
`MOVED_DEV_ROOTS` in `lib/dev-surface.ts` so the host-scoped rule is one constant, not a list
in the middleware.

## What is still gated on the marketing host

The gate is in `apps/console/src/middleware.ts` and runs **before the page or its data route**.
A refused request is a **401** with `cache-control: no-store` and
`x-robots-tag: noindex, nofollow`; it never returns the shell or a sign-in form.

Page paths:

| Path | Why |
|---|---|
| `/lab/accrual`, `/lab/accrual.json`, `/lab/accrual/export` | the cost-centre panel and its CSV |
| `/lab/mesh` | the soak panel |
| `/lab/refusals`, `/lab/refusals/export` | the refusal panel and its CSV |
| `/console/*` (every nested console internal) | the console's own internals; the `/console` page itself is the public sign-in surface and stays public |

Data routes (the console's internals, enumerated from the route tree — not guessed):

| Path | What it serves |
|---|---|
| `/api/scenarios` | the console scenario runner |
| `/api/auth-scan` | the read-only USDC-approval scan behind the console's SIWE panel |
| `/api/prefs` | the console preference sync (already SIWE-only; now also operator-allowlisted) |

## The three roots moved to the admin host (#1068)

| Path | Why it is an operator instrument |
|---|---|
| `/backlog` and everything under it | the operator's queue |
| `/manifest` and everything under it | the research-seed table, read from Supabase on every request |
| `/mocks`, `/mocks/1-setup` … `/mocks/6-fails`, `/mocks/index.json` | the storyboard, its six stories and its generated machine index |

`admin.paystage.xyz` allows those prefixes and then runs the **same** `isDevSurfacePath` gate:
no session or a non-allowlisted wallet gets the 401; an allowlisted session reaches the page.
Every known non-admin host — `paystage.xyz`, `www`, 402board, the402pump, intel402, sift402 —
answers 404 before the gate, whether or not a session is presented. Unknown hosts (localhost,
a workers.dev preview) still fall through to the gate so the build is checkable before DNS.

A new page added under `/backlog`, `/manifest`, `/mocks`, `/lab/<panel>` or `/console/<internal>`
is gated **by the prefix rule in `isDevSurfacePath`**, not by an entry in a table. A new page
under a moved root is private on the admin host and 404 on every public one the moment it
exists. A new console data route is added to the same predicate in one place; the route-tree
test fails when a dev route is not covered.

## Paths deliberately left public, and why

These are inside or beside the dev surface, so they are named rather than left ambiguous:

- **`/lab`** — the public probe-trend page. It is linked from `llms.txt`, read by
  `scripts/check-live-pages.mjs`, and is the evidence page the trend is published on. The
  **internal panels** under it are gated above; the root is not.
- **`/console`** — the public console and the **existing SIWE sign-in surface**. The 401 body
  sends an operator here. Gating it would make the session it asks for impossible to obtain
  with the current UI.
- **`/api/metrics`** — the landing page's public live-activity feed (`FunnelPanel`) and the
  input to `scripts/first-user-check.mjs`. Gating it would remove a public surface, so it stays
  public. This is a **named gap**, not an oversight.
- **`GET /api/seeds`** — public on purpose: `docs/plan/manifest-loop.md` calls the page private
  and the read-only data "the publishable half". `POST` and `PATCH` are already key-gated by
  `MANIFEST_KEY`. The `/manifest` page is gated on the admin host; its read endpoint is not.
- **`/api/build`** — the deploy-stamp endpoint `scripts/check-deployed-sha.mjs` reads. It
  publishes a commit SHA, not a secret, and a deploy check that cannot read it is not a check.
- Public product endpoints (`/api/siwe/*`, `/api/board/*`, `/api/hosted/*`, `/api/arena/*`,
  `/api/try`, `/api/pageview`, `/api/charts`, `/api/settled`, `/api/index-transfers`) are not
  console internals and are unchanged.

## The session it reuses

There is **no second identity system and no new secret**.

- the operator signs one SIWE message through the existing `/api/siwe` routes and gets the
  existing `paystage_siwe_session` cookie (`apps/console/src/lib/siwe/session.ts`);
- `authorizeSiftRequest` (`apps/console/src/lib/sift-auth.ts`) opens that cookie and checks the
  recovered address against the existing operator allowlist `SIFT_OPERATOR_ADDRESSES`;
- the dev-surface middleware branch calls the same function as `/sift/*`, so the two private
  surfaces cannot drift into two gates;
- a missing `SIWE_SESSION_SECRET` or an empty `SIFT_OPERATOR_ADDRESSES` **fails closed**.

No value is written to the repo, and **the gate needs no new variable**: it reuses
`SIWE_SESSION_SECRET` and `SIFT_OPERATOR_ADDRESSES`. If a later lane needs a separate dev
allowlist, the name is `DEV_OPERATOR_ADDRESSES`; this plan does not add it. The check-only name
`PAYSTAGE_SIWE_SESSION` is documented in `SECURITY.md`.

`.env.example` is not committed: this repo ignores `.env.*` and `scripts/check-staged-secrets.mjs`
(#441) refuses a staged environment file, because an environment file in a public repo is the
failure the rule exists to prevent. Names live in this plan and in `SECURITY.md`; values live
only in the operator's environment.

## Our own checks

- **`scripts/check-events-freshness.mjs`** reads `/lab/refusals/export`. That route is now gated.
  The check sends the existing session when `PAYSTAGE_SIWE_SESSION` is in the environment (name
  only, never a repo value). Without it, a 401 is reported as a **named gate refusal**, exits 2
  as "unknown", and never as "no decisions" or "fresh".
- **`scripts/check-live-pages.mjs`** reads `/lab` (public root, unchanged), so it keeps working.
  **#1068 makes a moved dev root a configuration failure (exit 2)**, not a page defect: a target
  under `/backlog`, `/manifest` or `/mocks` would be fetched from the marketing host (404) or
  the admin host without a session (401), and neither belongs in a public liveness list.
- **`scripts/first-user-check.mjs`** reads `/api/metrics`, named public above; unchanged.
- **`scripts/check-mocks-index.mjs`** and `check-brand-assets.mjs` read committed files, not the
  HTTP page, so the gate does not affect them.
- **`scripts/check-llms-txt.mjs` / `llms.txt`**: a moved dev root is removed from the public map
  because the page is private on the admin host and 404 on the marketing host. Listing either
  is a broken promise to an agent, so the check fails when one reappears in either map.

No check gets a bypass. If a check cannot present the same session, the approved outcomes are
"authenticate with the session cookie" or "fail with a named reason"; an unauthenticated 200 is
not one of them.

## Tests

`apps/console/tests/dev-surface.test.ts`:

1. every marketing-host gated path refuses an unauthenticated request with 401, `no-store` and
   `x-robots-tag: noindex, nofollow`, before the route runs;
2. the three moved roots refuse an unauthenticated request on `admin.paystage.xyz`, let an
   allowlisted session through, and answer 404 with or without a session on `paystage.xyz`,
   `www`, 402board, the402pump, intel402 and sift402;
3. a live operator session for an allowlisted address is let through; a non-allowlisted wallet
   and a missing allowlist/secret are refused; the admin host does not mirror public routes;
4. the route-tree walk derives every page/route file under `src/app` and asserts every route
   under the dev prefixes is covered and every moved route is separately identifiable; a
   synthesised new page under each dev prefix is covered without editing a list (private on the
   admin host, 404 on the marketing host), while `/lab` and `/console` roots stay public; every
   `/api` route is either gated or named public, so a new console data route fails until it is
   classified;
5. `llms.txt`, `llms-full.txt` and `docs/state/live-pages.json` name no moved dev root;
6. `.env.example` carries names only, no values.
