# Row #203 — Queue tab loop sources wired on 2026-12-31

The Queue tab's data layer already read the loop API (`/telemetry`, `/items`) and the Supabase
`loop_lanes` view in `apps/console/src/lib/admin-loop.ts` / `admin-lanes.ts`; this lane made the
deployment and data sources answer rather than adding UI.

## What was changed outside the repo

- **Supabase `public.loop_lanes`** — view already applied by the Master at 16:14 NZDT; this lane
  synced the 11 rows currently `taken` in the local `opsloop` into Supabase `loop.items` (and
  retired the stale master session / inserted the current one for `items_taken_by_fkey`). The 12
  old taken rows were removed from `state='taken'` (set to `cancelled`, lease cleared) so the
  view no longer serves the Dec 20–21 snapshot. Supabase REST `GET /rest/v1/loop_lanes` returns
  the 11 current rows. The Supabase `loop.items` mirror is still a snapshot; a recurring sync is
  needed for the view to stay current.
- **Console Worker secrets** — `LOOP_API_URL` and `LOOP_API_TOKEN` set on `paystage-console`
  through the Cloudflare API at 2026-12-31 05:30Z (two 100% `secret` deployments). No code
  deploy was needed.
- **Loop API reachability** — `paystage-loop-api` listens on `127.0.0.1:8788`; a `cloudflared`
  quick tunnel (random `trycloudflare.com` hostname) exposes it publicly with the bearer token
  enforced. The tunnel is an ephemeral `nohup` process; a named tunnel + systemd unit is a host
  task, not something a lane can install.
- **Local `opsloop` view** — `GET /telemetry` returned 500 (`statement timeout`) because
  `loop.loop_perf_hourly` did an O(n^3) concurrency self-join over 3,982 taken intervals and
  `loop.events` had only its primary-key index. Added `events_row_at_idx (row_id, at)` and
  `events_at_idx (at)` and replaced the local view with the equivalent sweep-line concurrency and
  waiting CTEs. Outputs match the old view on the sampled hours; the full 48-row query dropped
  from >60 s to ~0.47 s and `/telemetry?window=24h` now answers 200 in ~0.8 s.

## Verified at 2026-12-31 ~05:35Z

- `GET https://<quick-tunnel>/healthz` → 200; `/telemetry` without token → 401; with token →
  200, 54,200 bytes, ~1.0 s; `/items` with token → 200, 605,500 bytes, ~0.4 s.
- Worker settings list `LOOP_API_URL:secret_text` and `LOOP_API_TOKEN:secret_text`.
- `GET <supabase>/rest/v1/loop_lanes?...` with the service key → 200, 11 rows, current taken ids.

## Re-verified on resume at 2026-12-31 ~10:20Z

- The `cloudflared` quick tunnel and `loop-api.mjs` were still alive: `/healthz` 200; `/telemetry`
  without token 401; `/telemetry?window=24h` with token 200 in ~0.9 s (6 queue states, 48 hourly
  rows, `merge_health` with `conflict_rate` and `closures_by_day`); `/items` 200 in ~0.36 s
  (949 items, 467 closed with both dates).
- Worker settings still list `LOOP_API_URL:secret_text` and `LOOP_API_TOKEN:secret_text`; the
  Worker was redeployed by CI at 10:14Z and the secret bindings survived.
- Supabase `loop_lanes` had drifted since the 05:35Z sync (old leases from 07:xxZ, row 197 since
  closed, row 2166 taken at 10:12Z). Re-synced `loop.items` from local `opsloop` in one
  transaction: 11 current taken rows upserted/inserted (79, 80, 190, 192, 193, 195, 196, 199,
  202, 203, 2166), row 197 set to `cancelled` with its lease cleared. Supabase REST
  `GET /rest/v1/loop_lanes` now returns 200 with those 11 rows and live leases.

## Left for the host / CoS

- Make the loop API route durable (named Cloudflare Tunnel or another stable public URL; the
  recorded 2026-12-17 no-tunnel decision is reversed by this row's done-when) and set the Worker
  secret to that stable URL.
- Sync Supabase `loop.items` on a schedule (or fold it into the hourly admin rollup) so
  `loop_lanes` reflects claims taken after this lane.
