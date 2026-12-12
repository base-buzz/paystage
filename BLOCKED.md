# BLOCKED — live database verification for #718

Status: the code path and its tests are complete; **the live Supabase write/read is not verified in this container**.

## What is proven

- `apps/console/tests/arena-join.test.ts` runs the real `POST /api/arena/join` and `GET /api/arena/join` handlers
  against a PostgREST-shaped stub:
  - anonymous `{ handle: "ada" }` → `200`, `points: 10`, server `signature` and `issuedAt`;
  - invalid handle / malformed JSON → `400`, no row written;
  - sixth opening attempt from one source → `429`, no row written;
  - a second opening entry for the same handle → `409`, one row;
  - a client-supplied `points: 9999` is ignored and the row stores `10`;
  - two `GET`s return the same handle, points and all-time rank;
  - the same rows under a season-2 window keep the same all-time handle and rank.
- `apps/console/tests/arena-social.test.ts` renders the join rule above the tabs.
- `npx tsc --noEmit` exits 0.

## What is not proven, and the exact reason

The container has no live database and no network credentials for one. The handler was not pointed at a real
`arena_beacons` table, so this is unverified:

- a real PostgREST `POST` inserts the row and its `issued_at` / `signature` columns;
- a real `GET` reads the row back from Supabase;
- the hand-applied DDL in `apps/console/sql/arena_beacons.sql` has run against the deployment.

There was no failing command to paste: the live path was deliberately not attempted rather than reported as passing.

## What would unblock it

1. Apply `apps/console/sql/arena_beacons.sql` to the deployment (it now adds nullable `issued_at` and `signature`).
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the console environment.
3. Set `ARENA_BEACON_SECRET` so the route signs with the deployment key instead of the test-only ephemeral key.
4. Run the same two requests against the deployed console and confirm `GET` returns the same `handle` and `rank`.

---

# BLOCKED — the replacement mint for #436 needs the issuer's signature and service token

Status: the decision and the page are shipped; **the page cannot mint the replacement itself**, and it does not pretend to.

## What is proven

- `docs/decisions.md` records **replacement, not edit**: a new signed envelope, a new serial, the old one named as superseded-by; no edit route, and no automatic revocation.
- `apps/console/src/app/m/[serial]/` renders the read view, the immutability statement (the terms are inside the ES256 signature), and the replacement hand-off with the exact request path.
- `apps/console/src/lib/mandate-replace.ts` is the client the issuer backend runs: it posts `{ envelope }` to the existing `POST /v1/mandate` with the bearer service token, and parses `{ serial, verification_url }`.
- `apps/console/tests/mandate-replace.test.ts` posts a fixture envelope to a stubbed fetch and asserts the route, method, `Authorization`, body shape and answer; `apps/console/tests/mandate-page.test.ts` asserts the rendered page has no control that claims to edit a signed mandate.

## What is not proven, and the exact reason

`POST /v1/mandate` (`apps/hosted/src/routes/mandate-mint.ts`) requires two values a public page cannot hold:

- **`Authorization: Bearer <MANDATE_MINT_TOKEN>`** — the service token checked before the body is parsed; unset refuses every mint with `503 mandate_mint_not_configured`, and a browser credential is refused with `401 mandate_mint_unauthorized`.
- **`envelope.signature`** — an ES256 signature over the new terms, made with the issuer's signing key (`RECEIPT_SIGNING_KEY_PKCS8`, a hosted Worker binding). The console deployment has neither this key nor the token.

The public read the page renders also omits **`agent`**, **`kid`** and **`scope.allowed_payees`**, so the page cannot even assemble the envelope's unchanged half. And no field records the old serial: the mandate object, the mint body and `GET /v1/mandate/:serial` have no **`superseded_by`**; the mint route reads only `envelope`, `revocations` and `org_unit`, so a body-level `supersedes` would be dropped.

## What would unblock it

1. Decide where the replacement is **issued** — the issuer backend that already holds `RECEIPT_SIGNING_KEY_PKCS8` and `MANDATE_MINT_TOKEN` — and give the page a signed hand-off (for example a short-lived signed replacement request) rather than the key or token.
2. Add a signed **`superseded_by`** field (plus the read projection and migration) so the new serial can be shown on the old page. Without it the page can state the rule but cannot display the pair.
3. Point the console at that issuer flow and verify against a deployed mint: old serial stays `active` until the separate revoke statement, new serial answers `active`, and the old page names the new one.
