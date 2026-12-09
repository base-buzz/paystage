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
